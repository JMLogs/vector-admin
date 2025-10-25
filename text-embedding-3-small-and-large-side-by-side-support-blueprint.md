Below is a **complete, opinionated blueprint** for transforming this repo to support **`text-embedding-3-small` (1536-D)** and **`text-embedding-3-large` (3072-D)** side-by-side with the current **`text-embedding-ada-002` (1536-D)**—covering **what must change**, **what should change**, and **what you can leave alone**. It’s organized by **cross-cutting concerns** and then **per directory** (backend, docker, document-processor, frontend, workers, images). I also include exact **validation gates** so you can tell when you’re done.

---

# **0\) What changes are essential vs. optional**

| Area | Essential (blockers) | Optional (quality & ops) |
| ----- | ----- | ----- |
| **Vector stores (Pinecone/Qdrant/Weaviate/Chroma)** | New (or verified) **collections per model+dim**, enforce **dimension** at create-time; don’t mix spaces; **re-embed** all docs for new model(s). | Tune ANN params for 3072-D (HNSW/IVF), add collection metadata (model tag), background compaction. |
| **DB / Prisma** | If you persist vectors in DB: ensure schemas tolerate **different dims** or store in the vector DB only. If DB stores only metadata/ids, no schema change is required. | Add workspace-level fields for **active model** and **read/write targets** to control dual-write and cutover. |
| **Backend read/write paths** | Centralize “**readTarget**” (single) vs “**writeTargets**” (1..N) per workspace; every write fans out to all writeTargets, every read uses readTarget. | Add migration endpoints & progress reporting, enforce cross-workspace compatibility on queries. |
| **Workers / Jobs** | Backfill job that **re-embeds** documents with chosen new model and upserts into the **target collection**; throttling. | Dual-write on real-time changes; idempotent vector IDs scoped by model tag. |
| **Chunking / Tokenization** | Keep chunking unchanged at first; do **not** mix embeddings from different models in same index. | Re-tune chunk size/overlap and top-k per model; add model-aware thresholds. |
| **Env / Docker** | Distinct **env flags** for model choice; compose override for a second stack on **:3011/:3010**; isolated data. | Separate DB/schema per stack during migration; rate-limit envs for workers. |
| **Frontend** | Display **model \+ dimension** in Workspace Settings; block “search across workspaces” if dims differ. | Add migration UI (start, progress, cutover, retire). |
| **Testing / CI** | Add smoke tests to assert **vector length** (1536/3072) per model; forbid mixing in a single search. | RAG regression suite split by model; perf budgets per dimension. |

---

# **1\) Cross-cutting contracts you must introduce (small, stable)**

## **1.1 Collection naming (follow this everywhere)**

`{orgSlug}:{workspaceSlug}:{modelTag}:{version}`  
`# modelTag: ada002 | te3s | te3l`  
`# version: v1, v2… (bump if you change chunking or filters)`

## **1.2 Workspace “routing” (tiny JSON contract)**

Keep it in DB (or config service). Minimal shape:

`{`  
  `"readTarget":  { "model":"text-embedding-ada-002", "dim":1536, "collection":"org:ws:ada002:v1" },`  
  `"writeTargets":[ { "model":"text-embedding-ada-002", "dim":1536, "collection":"org:ws:ada002:v1" } ],`  
  `"migrations":[]`  
`}`

* **Reads** hit `readTarget` only.

* **Writes** fan out to `writeTargets`.

* During migration: add the new target to `writeTargets` and start the backfill.

## **1.3 Model → dimension map (single source of truth)**

`const MODEL_DIMS = {`  
  `"text-embedding-ada-002": 1536,`  
  `"text-embedding-3-small": 1536,`  
  `"text-embedding-3-large": 3072,`  
`};`

Everywhere you create/ensure a collection, verify the dimension.

---

# **2\) Backend (Node/Prisma/REST)**

**Essential**

1. **Central read/write helpers** (one file, imported by all routes & services):

`function getReadTarget(workspace){ return workspace.embed_config.readTarget; }`  
`function getWriteTargets(workspace){`  
  `return workspace.embed_config.writeTargets?.length`  
    `? workspace.embed_config.writeTargets`  
    `: [workspace.embed_config.readTarget];`  
`}`

2. **All write paths** (document ingest, updates, deletes) must iterate `getWriteTargets(ws)` and call the vector provider with the **right collection \+ dimension**.

3. **All read paths** must use only `getReadTarget(ws)`; reject cross-workspace searches where `active_embed_dim` differs.

4. **Provider adapters** (`utils/vectordatabases/providers/*/index.js`): add `ensureCollection({name, dim, metadata})`. Throw if an existing collection’s `dimension != dim`.

5. **OpenAI embedding client** (`utils/openAi/index.js` or new `utils/embeddings/openai.js`): accept `model`, **return vector** and assert `length === MODEL_DIMS[model]`.

**Supplementary**

* Add endpoints: start migration, get progress, cutover, retire old.

* Store progress counters in workspace `embed_config` for the UI.

**Validation gates**

* Unit: embedding call returns 1536/3072 length as expected.

* Route tests: write → appears in correct provider collection; read → pulls only from `readTarget`.

---

# **3\) Workers (queue functions)**

**Essential**

* **Backfill worker** (new function or reuse `updateEmbedding`):

  * Inputs: workspace id, `to.model`, `to.collection`, `to.dim`.

  * Paginates docs, embeds with `to.model`, upserts into `to.collection`.

  * **Throttle** with `BACKFILL_MAX_QPS` and `BACKFILL_BATCH_SIZE`.

  * Periodically updates `progress` under `workspace.embed_config.migrations[i]`.

* **Dual-write on live changes**: when documents are created/updated/deleted, the same job should fan out to **all writeTargets** (idempotent vector IDs must include model tag to avoid clashes).

**Supplementary**

* Model-specific ANN tuning (e.g., Qdrant HNSW params higher for 3072).

* Retry policy awareness: 3072-D vectors are larger → consider bigger timeouts.

**Validation gates**

* Backfill on a sample workspace hits **100%** with no provider errors.

* Live write path pushes to both targets when migration is “running”.

---

# **4\) Document-processor (Python)**

**Essential**

* **No mixing**: the processor should not attempt to read from one model’s index and write another into the same collection.

* If the processor calls embeddings directly (some setups do), it must be fed the **model** and **target collection** externally (env or job payload), not hardcoded.

**Supplementary**

* Later: re-tune chunk size/overlap separately for 3-large (3072 gives different recall/precision curves).

* Ensure Python deps (OpenAI lib) support the `text-embedding-3-*` endpoints.

**Validation gates**

* A batch extraction followed by embed+upsert produces correct vector length in the target collection(s).

---

# **5\) Frontend (Vite/React)**

**Essential**

* **Workspace Settings**: display `Active model`, `DIMENSIONS`, and **Collection**.

* **Search across workspaces** UI: filter/disable mixing incompatible dims; show a tooltip explaining why.

**Supplementary**

* Add migration controls:

  * Start migration to 3-small / 3-large.

  * Progress bar (reads `workspace.embed_config.migrations[]`).

  * “Flip reads” button when status is `cutover-ready`; confirm modal.

  * “Retire old” button after cutover.

**Validation gates**

* When two workspaces differ in `active_embed_dim`, multi-select search blocks with a clear message.

* Migration buttons call the backend and reflect progress.

---

# **6\) Docker / Env / Infra**

**Essential**

* **Second stack** to validate end-to-end:

Untracked override (host-ports only):

 `# docker/docker-compose.3011.yml (gitignored)`  
`services:`  
  `backend:`  
    `ports: ["3011:3001"]`  
    `environment:`  
      `- OPENAI_EMBEDDING_MODEL=text-embedding-3-small   # or 3-large`  
      `- PUBLIC_API_BASE_URL=http://localhost:3011`  
      `- CORS_ORIGIN=http://localhost:3010`  
  `frontend:`  
    `ports: ["3010:3000"]`  
    `environment:`  
      `- NEXT_PUBLIC_API_BASE_URL=http://localhost:3011`  
  `# db: optionally expose a different host port, or better: a separate DB/schema`

* 

Run:

 `cd docker`  
`docker compose -p vectoradmin3011 -f docker-compose.yml -f docker-compose.3011.yml up -d --build`

*   
* **Isolate data**:

  * Use a **separate database** or **schema** for the new stack (env).

  * For vector DBs, collections follow the **naming convention** and correct **dimension**.

**Supplementary**

Rate-limit envs for workers:

 `BACKFILL_MAX_QPS=3`  
`BACKFILL_BATCH_SIZE=200`

* 

**Validation gates**

* `curl :3001/health` remains OK; `curl :3011/health` OK.

* Provider dashboards show distinct collections (`…:ada002:v1`, `…:te3s:v1`, `…:te3l:v1`) with the right dimension.

---

# **7\) Vector DB providers (Pinecone / Qdrant / Weaviate / Chroma)**

**Essential (per provider adapter)**

* `ensureCollection({ name, dim, metadata })` must:

  * Create if missing with **exact dimension**.

  * **Refuse** (throw) if existing dimension ≠ requested.

  * Attach metadata: `{ model: <name>, dim, version: <v> }` when provider supports it.

* Upsert/query/delete calls must include the **collection name** from the workspace’s target.

**Provider-specific notes**

* **Pinecone**: dimension set at index creation; different dims → different indexes or namespaces. Prefer **different indexes** per model to avoid confusion.

* **Qdrant**: `vectors.size` fixed per collection; for 3072-D adjust HNSW params (`m`, `ef_construct`) as needed for recall.

* **Weaviate**: `vectorIndexConfig` & class schema bound to dim; create new classes for 3072-D.

* **Chroma**: does not enforce size but **you must not mix** dims; treat it as if it did—create separate collections and assert vector length in code.

**Validation gates**

* Creating `…:te3l:v1` with `dim=3072` succeeds; attempts to reuse `…:ada002:v1` for 3072 should fail fast with a clear error.

---

# **8\) Safety rails**

* **Never** write vectors from different models into the same collection.

* **Never** run cross-workspace search if `active_embed_dim` differs; fail with an actionable error.

* **Always** compute vector IDs with a **model tag** (`ada002|te3s|te3l`) so de-dup & deletes are idempotent per space.

* **Always** assert `returned_vector.length === MODEL_DIMS[model]` after embedding; log & drop on mismatch.

---

# **9\) Cutover procedure (per workspace)**

1. **Start migration** → add new target to `writeTargets`, `status=running`; kick off backfill worker.

2. **Monitor** progress until `100%`.

3. **Cutover** → set `readTarget = toTarget`; `writeTargets = [readTarget]`; `status = cutover-done`.

4. **Observe** for a retention window.

5. **Retire old** collection (delete/archive).

---

# **10\) Done-criteria (green checklist)**

* Embedding client returns **1536** for `ada-002` and `3-small`, **3072** for `3-large`.

* Provider adapters refuse wrong-dimension upserts.

* All writes fan out to `writeTargets`; all reads use `readTarget`.

* Backfill completes with **0** provider errors at **configured QPS**.

* UI shows **model \+ dim \+ collection**; blocks incompatible multi-workspace searches.

* :3001 stack (Ada) unaffected; :3011 stack (3-small / 3-large) healthy.

* One workspace fully migrated, cut over, and stable under normal load.

---

## **Practical notes responding to your points**

* **Dimensionality is schema:** Pinecone/Qdrant/Weaviate enforce it; Chroma doesn’t, but your code **must**. Treat every model+dim as a separate collection/class/index.

* **`ada-002` vs `3-small` (both 1536-D):** vectors live in different manifolds; **do not mix**. You can reuse **ANN params and storage footprint**, but you **must** re-embed everything.

* **`3-large` (3072-D):** expect \~2× storage and slower queries at the same recall without retuning. Plan capacity accordingly.

* **Tokenizers/chunking:** leave as-is initially (to reduce moving parts); evaluate and re-tune after migration with your RAG testing tools.

* **Containers & env:** keep the working app on **:3001**, bring up the new stack on **:3011/:3010**, and point it at separate DB/schema \+ separate vector collections; that gives you a **true side-by-side** environment to validate before cutting over any production workspace.

---

If you want, I can convert this plan into a concise **implementation checklist** tailored to your tree (file paths \+ function stubs you can paste) — but the blueprint above is everything you need to execute safely end-to-end.

##### **You said:**

Kindly transform this request into a comprehensive implementation checklist. Additionally, I would like to inquire whether it is necessary to utilise an OpenAI Pro subscription or deploy a collective of Codex agents to successfully accomplish the task at hand. A detailed and systematic approach will be highly beneficial for ensuring thorough execution.

###### **ChatGPT said:**

Awesome—here’s a **straight-through implementation checklist** you can follow to add **side-by-side enablement** (Ada \+ 3-small \+ 3-large) **and** a safe **dual-write migration**. I’ve grouped it into phases with exact file paths from your tree, concrete edits, commands, verification steps, and rollback notes.

At the end I answer your subscription/“Codex agents” question.

---

# **Phase 0 — Prep & guardrails (no code yet)**

**Create a safety worktree (optional but nice)**

 `# from C:\Users\josep`  
`git worktree add vector-admin-embed feature/user-embeddings`  
`cd vector-admin-embed`

1. 

**Decide collection naming convention (use everywhere)**

 `{orgSlug}:{workspaceSlug}:{modelTag}:{version}`  
`# modelTag: ada002 | te3s | te3l`  
`# version: v1, v2, …`

2. 

**Define model→dimension map (single source of truth)**

 `text-embedding-ada-002 → 1536`  
`text-embedding-3-small → 1536`  
`text-embedding-3-large → 3072`

3. 

---

# **Phase 1 — Data contracts (tiny, durable)**

## **1A) Workspace routing fields (minimal DB change)**

**File:** `backend/prisma/schema.prisma`  
 Add three fields to `workspaces` (names can be exact below or equivalent):

`model workspaces {`  
  `id                Int     @id @default(autoincrement())`  
  `name              String`  
  `// ... existing fields ...`

  `active_embed_model  String   @default("text-embedding-ada-002")`  
  `active_embed_dim    Int      @default(1536)`  
  `embed_config        Json     @default("{}")`  
`}`

**Run:**

`cd backend`  
`npx prisma migrate dev -n embed_routing_fields`  
`npx prisma generate`  
`cd ..`

**Verification:**

* `npx prisma studio` shows new columns on `workspaces`.

* Existing rows get defaults (no breakage).

If you absolutely cannot change DB schema, you can store the same JSON in your existing settings blob or a sidecar KV—but the fields above are the cleanest long-term.

---

# **Phase 2 — Provider adapters (Pinecone/Qdrant/Weaviate/Chroma)**

## **2A) Add `ensureCollection` to each adapter**

**Files:**

* `backend/utils/vectordatabases/providers/pinecone/index.js`

* `backend/utils/vectordatabases/providers/qdrant/index.js`

* `backend/utils/vectordatabases/providers/weaviate/index.js`

* `backend/utils/vectordatabases/providers/chroma/index.js`

**Add:**

`async function ensureCollection({ name, dim, metadata = {} }) {`  
  `// 1) If collection/index/class is missing → create with 'dim'`  
  `// 2) If exists with a different dim → throw (don’t reuse)`  
  `// 3) Optionally attach metadata: { model, dim, version }`  
`}`  
`module.exports = { /* existing exports..., */ ensureCollection };`

**Verification:**

* Calling `ensureCollection({name:'org:ws:te3l:v1', dim:3072})` creates the correct container.

* Calling with wrong dim against existing collection throws fast with a clear message.

**Rollback:** No persisted changes if you only created new collections.

---

# **Phase 3 — Embedding client (model & length checks)**

## **3A) Centralize embedding calls**

**File (new):** `backend/utils/embeddings/openai.js`

`const OpenAI = require("openai");`  
`const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });`

`const MODEL_DIMS = {`  
  `"text-embedding-ada-002": 1536,`  
  `"text-embedding-3-small": 1536,`  
  `"text-embedding-3-large": 3072,`  
`};`

`async function embed(text, model) {`  
  `if (!client.apiKey) throw new Error("Missing OPENAI_API_KEY");`  
  `const r = await client.embeddings.create({ model, input: text || "" });`  
  `const vec = r.data[0].embedding;`  
  `const exp = MODEL_DIMS[model];`  
  ``if (exp && vec.length !== exp) throw new Error(`Dim mismatch: ${vec.length} !== ${exp}`);``  
  `return { model, vector: vec, dim: vec.length };`  
`}`

`module.exports = { embed, MODEL_DIMS };`

**Verification (smoke):**

`cd backend`  
`node -e "const {embed}=require('./utils/embeddings/openai');(async()=>{console.log(await embed('ok','text-embedding-3-small'));})();"`

Look for `dim:1536`. Repeat for `text-embedding-3-large` → `dim:3072`.

---

# **Phase 4 — Read/Write routing helpers**

## **4A) Add helpers**

**File (new):** `backend/utils/search/routing.js`

`function getReadTarget(ws){`  
  `return ws.embed_config?.readTarget || {`  
    `model: ws.active_embed_model,`  
    `dim: ws.active_embed_dim,`  
    `` collection: `${ws.orgSlug}:${ws.slug}:ada002:v1` ``  
  `};`  
`}`  
`function getWriteTargets(ws){`  
  `const rt = getReadTarget(ws);`  
  `const wts = ws.embed_config?.writeTargets;`  
  `return (Array.isArray(wts) && wts.length) ? wts : [rt];`  
`}`  
`module.exports = { getReadTarget, getWriteTargets };`

**Verification:**

* Unit test with mocked workspace JSON returns expected targets.

---

# **Phase 5 — Wire providers everywhere**

## **5A) Write paths → fan-out to all write targets**

Touch the places that upsert/delete vectors:

* `backend/utils/search/documentEmbeddings/index.js`

* `backend/utils/search/workspaceDocuments/index.js`

* Any `add*/update*/delete*` helper that talks to providers

* Worker functions under:

  * `workers/functions/add*Document/*/index.js`

  * `workers/functions/updateEmbedding/index.js`

  * `workers/functions/deleteEmbedding/index.js`

**Change pattern:**

`const { getWriteTargets } = require("../../utils/search/routing");`  
`// ...`  
`const targets = getWriteTargets(workspace);`  
`for (const t of targets) {`  
  `await provider.upsert({ collection: t.collection, vectors /*...*/ });`  
`}`

**Deletion:** same loop, calling provider.delete on each target.

**Verification:**

* Create/update/delete one doc → confirm it shows/changes/disappears in **every** collection listed in `writeTargets`.

**Rollback:** revert to single-target write if needed (edit JSON in DB to remove extra target).

---

# **Phase 6 — Read paths guardrails**

## **6A) Always read from only the readTarget**

Search/list endpoints:

* `backend/endpoints/v1/documents/index.js`

* `backend/endpoints/v1/workspaces/index.js`

* Tools/RAG paths:

  * `backend/endpoints/v1/tools/*`

  * `backend/utils/toolHelpers/*`

**Change pattern:**

`const { getReadTarget } = require("../../utils/search/routing");`  
`const t = getReadTarget(workspace);`  
`const result = await provider.query({ collection: t.collection, /*...*/ });`

## **6B) Block cross-workspace search for incompatible dims**

Where you accept multi-workspace queries:

* `backend/utils/toolHelpers/workspaceSimilaritySearch.js`

* Any endpoint that aggregates across workspaces

**Add:**

`const dims = selectedWorkspaces.map(ws => ws.active_embed_dim);`  
`const uniqueDims = new Set(dims);`  
`if (uniqueDims.size > 1) {`  
  `return res.status(400).json({ error: "Incompatible workspaces: dimensions differ" });`  
`}`

**Verification:**

* Multi-workspace search with mixed dims returns 400\.

* Same-dim selection succeeds.

---

# **Phase 7 — Migration endpoints (tiny API)**

**File:** `backend/endpoints/v1/workspaces/index.js`

1. **Start migration**

   * `POST /v1/workspaces/:id/migrations`

   * Body: `{ "toModel": "text-embedding-3-small" | "text-embedding-3-large" }`

   * Steps:

     * Compute `to.dim` (1536 or 3072), `to.collection` via convention.

     * `ensureCollection({ name: to.collection, dim: to.dim })`.

     * Update workspace:

       * `embed_config.writeTargets = [readTarget, to]`

       * Append new `migrations[]` with `status:"running", progress:{totalDocs:0,doneDocs:0,percent:0}`

     * Enqueue worker job: `backfillWorkspace(to)`.

2. **List migrations**

   * `GET /v1/workspaces/:id/migrations` → return `embed_config.migrations`.

3. **Cutover**

   * `POST /v1/workspaces/:id/migrations/:idx/cutover`

   * Steps:

     * Verify migration `status === "cutover-ready"`.

     * Set `readTarget = migrations[idx].to`

     * `active_embed_model/dim` match the `to`.

     * `writeTargets = [readTarget]` (turn off dual-write).

     * Set status `cutover-done`.

4. **Retire old**

   * `POST /v1/workspaces/:id/migrations/:idx/retire-old`

   * Delete or archive `from.collection`.

**Verification:**

* Start → writeTargets now has 2 entries; provider shows the new collection exists.

* Cutover flips read target.

* Retire deletes the old collection.

**Rollback:**

* If something goes wrong during running: set writeTargets back to a single entry (readTarget), mark migration `aborted`.

---

# **Phase 8 — Backfill worker (dual-write migration)**

**File (new):** `workers/functions/updateEmbedding/backfillWorkspace.js`

**Skeleton:**

`const { embed } = require("../../../utils/embeddings/openai");`  
`const provider = require("../../../utils/vectordatabases/providers/..."); // whichever you use`  
`const BATCH = Number(process.env.BACKFILL_BATCH_SIZE || 200);`  
`const QPS = Number(process.env.BACKFILL_MAX_QPS || 3);`

`module.exports = async function backfillWorkspace({ workspaceId, to }) {`  
  `// 1) page documents`  
  `// 2) for each batch:`  
  `//    - build text to embed`  
  `//    - const { vector } = await embed(text, to.model)`  
  `//    - await provider.upsert({ collection: to.collection, vectors:[...] })`  
  `//    - throttle to QPS`  
  `// 3) update progress in workspace.embed_config.migrations[idx]`  
  `// 4) when 100% → status = "cutover-ready"`  
`};`

**Verification:**

* Progress increases; provider target fills up; no dimension errors.

---

# **Phase 9 — Frontend changes (small, targeted)**

**Files:**

* `frontend/src/pages/WorkspaceDashboard/.../Settings/index.tsx`

  * Show **Active model**, **DIMENSIONS**, **Collection** from `readTarget`.

  * Buttons:

    * “Start migration → 3-small” / “→ 3-large”

    * Progress bar

    * “Flip reads” (enabled at `cutover-ready`)

    * “Retire old” (after cutover)

* `frontend/src/pages/Tools/RAGTesting/NewTestForm/WorkspaceSearch/index.tsx`

  * Filter multi-select to only same-dim workspaces; show tooltip if incompatible.

**Verification:**

* Settings page reflects server values; buttons call the endpoints and UI updates as status changes.

* Incompatible cross-workspace search is blocked in UI (and still blocked by backend).

---

# **Phase 10 — Second Docker stack (end-to-end validation)**

**File (untracked):** `docker/docker-compose.3011.yml`

`services:`  
  `backend:`  
    `ports: ["3011:3001"]`  
    `environment:`  
      `- PUBLIC_API_BASE_URL=http://localhost:3011`  
      `- CORS_ORIGIN=http://localhost:3010`  
  `frontend:`  
    `ports: ["3010:3000"]`  
    `environment:`  
      `- NEXT_PUBLIC_API_BASE_URL=http://localhost:3011`  
`# optionally expose db host port if you need manual psql access`

**Run:**

`cd docker`  
`docker compose -p vectoradmin3011 -f docker-compose.yml -f docker-compose.3011.yml up -d --build`

**Verification:**

`curl -sf http://localhost:3001/health && echo ":3001 ok"`  
`curl -sf http://localhost:3011/health && echo ":3011 ok"`

**Isolation checklist:**

* Use a **separate database/schema** by env (or separate vector collections) for :3011.

* Ensure provider shows `…:te3s:v1` and/or `…:te3l:v1` filling only from the :3011 stack.

---

# **Phase 11 — Tests & gates**

1. **Unit**

   * Embedding client returns expected lengths for all three models.

   * Routing helpers return correct targets for mock workspaces.

2. **Integration**

   * Write path creates vectors in **all** writeTargets.

   * Read path queries only readTarget.

3. **Migration E2E**

   * Start migration → dual-write.

   * Backfill reaches 100% → `cutover-ready`.

   * Cutover flips reads; dual-write off.

   * Retire removes old collection.

4. **Cross-workspace guard**

   * Mixed dims → 400 in API; UI disables.

---

# **Phase 12 — Rollout & rollback plan**

**Rollout (workspace by workspace):**

1. Start migration to 3-small (safer) or 3-large (better quality, more cost).

2. Watch progress & query quality.

3. Cut over.

4. After retention window, retire old collection.

**Rollback:**

* If issues appear post-cutover, you can flip `readTarget` back to the old collection instantly (and re-enable dual-write temporarily if needed).

---

# **Do you need OpenAI Pro or Codex “agents”?**

* **OpenAI Pro subscription:** **Not required** for this work. You only need a **standard OpenAI API key with embeddings access** and sufficient **rate limits/budget**. The `text-embedding-3-small` and `text-embedding-3-large` models are regular API embedding models billed per input token.

* **Codex / agent collectives:** **Not needed.**

  * **Codex** (the old code models) is deprecated and unrelated to embeddings.

  * You do **not** need an “agent swarm” to run this migration—your existing worker jobs plus the backfill function above are enough.

  * What *does* matter: API throughput and provider quotas. If you expect large re-embeds, throttle (`BACKFILL_MAX_QPS`) and batch to stay within limits.

**Practical tips**

* Start with **3-small** for compatibility (1536-D footprint) and lower cost.

* Pilot migration on one non-critical workspace first; record recall/precision deltas in your RAGTesting tool.

* For **3-large**, provision more vector DB storage and expect slower queries unless you adjust ANN params.

---

## **One-page TL;DR (copy/paste)**

1. Add `active_embed_model`, `active_embed_dim`, `embed_config` to `workspaces`.

2. Add `ensureCollection({name,dim})` to each vector provider; fail on wrong dim.

3. Create `utils/embeddings/openai.js`; assert vector length per model.

4. Add `getReadTarget/getWriteTargets` and refactor **all writes** to fan-out; **reads** use only readTarget.

5. Add migration endpoints (start/status/cutover/retire) and a **backfill worker** (throttled).

6. Frontend: show model/dim/collection; block mixed-dim searches; add migration controls.

7. Run a **second Docker stack** on :3011/:3010 with isolated DB/collections; validate end-to-end.

8. Migrate one workspace → cutover → evaluate → repeat; retire old collections after retention.

9. You **do not** need OpenAI Pro or Codex agents—just a normal API key and sensible throttling.

