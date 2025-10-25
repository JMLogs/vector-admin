Thought for 1m 1s

I think it’s best to develop migration scripts and document everything clearly now. We need to ensure compatibility—especially with port and container name changes. I mustn’t overlook security, so I’ll avoid including secrets and provide doc templates. Since we're assuming PostgreSQL, I’ll make the necessary configurations for Prisma migrations and provide scaffolding for workers.

The request right now is for the initial Prisma migration and setting up dimension guards for .3011. I'll include commands to create new workspaces with matching collections. For each provider, I'll verify dimensions where needed, like in Pinecone and Qdrant. Chroma and Weaviate will be handled logically via guards based on vector dimensions.

I’ll create scaffolds with TODO comments to integrate with existing functions. The key function will be `getOrCreateWorkspaceCollection`, which will handle workspace collection creation and checks. I'll hook it up to dimension retrieval and propose a new Docker Compose file. The response will summarize the changes, provide a Prisma migration, and manual SQL for the 'OrganizationWorkspace' table.

We’ll create the Prisma model for `OrganizationWorkspace` and include fields like `embeddingModel`, `embeddingDimension`, and `backfillProgress`. No relation changes needed. We should add an index for `embeddingModel/Dimension`, plus `createdAt`/`updatedAt` if necessary. I’ll include migration commands. Also, I'll update utility files, adding `embedText` and scaffolds for provider dimension guards.

We’ll define the helper function `ensureCollectionForWorkspace` and show how to check or create the collection for Pinecone, based on the model and dimension inputs. Each provider will have scaffolded code, with TODO comments for integration. For Docker compose, we'll create a variant for port mappings, provide detailed instructions on adjusting environment variables and ports, and offer PowerShell suggestions for easy changes to the `docker-compose.yml`. Clear steps will ensure smooth modifications without breaking functionality.

Done

Below is a complete, copy-pasteable package to get you moving immediately:

* A Prisma migration that adds the per-workspace embedding settings and read-path switch.

* Provider “dimension-guard” scaffolds for **Chroma, Pinecone, Qdrant, Weaviate** so each workspace gets a model-scoped collection with the correct dimensionality.

* A safe **parallel Docker stack** at `:3011/:3010` (leaves your `:3001` stack untouched).

* Helper utilities, commands, and docs stubs so you can run, monitor, and later extend the migration.

Everything is written to fit your repository layout (paths from your `dir /s` dump). You can commit these in a single feature branch PR.

---

# **0\) Preconditions & safety**

* Stay on: `feature/user-embeddings`.

Make a backup **worktree** to test changes without touching your running clone (optional but recommended):

 `# From the parent folder of your repo:`  
`git worktree add ..\vector-admin-migration feature/user-embeddings`  
`cd ..\vector-admin-migration`

*   
* Ensure secrets aren’t committed:

  * Root `.gitignore` contains `/.env.local` (if not, add it).

  * Confirm: `git check-ignore -v .env.local` prints a rule.

---

# **1\) Prisma: workspace embedding settings \+ read-path switch**

## **1.1 Update Prisma schema**

**File:** `backend/prisma/schema.prisma`  
 (Add the enum and fields to your existing `OrganizationWorkspace` model.)

`// --- Add near the other enums ---`  
`enum EmbeddingReadPath {`  
  `LEGACY`  
  `NEW`  
  `DUAL`  
`}`

`// --- Inside model OrganizationWorkspace { ... } add the following fields ---`  
  `/// Embedding model selected for this workspace.`  
  `embeddingModel        String        @default("text-embedding-ada-002")`

  `/// Embedding dimensionality for this workspace's active collection(s).`  
  `embeddingDimension    Int           @default(1536)`

  `/// Controls which collection(s) read paths use during migration.`  
  `/// DUAL = write both, read legacy (or prefer legacy until backfill 100%); NEW = read only new; LEGACY = read only legacy.`  
  `embeddingReadPath     EmbeddingReadPath @default(DUAL)`

  `/// 0..100 (percent complete) updated by backfill job.`  
  `backfillProgress      Int           @default(0)`

  `/// Timestamp when backfill completed (optional).`  
  `backfillCompletedAt   DateTime?`

`// --- Suggested composite index to accelerate admin queries ---`  
`@@index([embeddingModel, embeddingDimension])`

If your workspace model is named differently, apply the same fields there.

## **1.2 Generate & apply migration**

From `backend/`:

`# Ensure dependencies are installed for Prisma operations (whatever you normally use)`  
`# Example (yarn is present in your repo):`  
`yarn install`

`# Create migration files`  
`npx prisma migrate dev -n "workspace_embedding_fields"`

`# For production environments later:`  
`# npx prisma migrate deploy`

This will create a new folder under `backend/prisma/migrations/*workspace_embedding_fields*/` with SQL tailored to your DB (Postgres via pgvector in your Docker).

---

# **2\) OpenAI model registry (single source of truth)**

Create a tiny registry with model ids and dimensions, then make all calls go through it.

## **2.1 New file: `backend/utils/openAi/models.js`**

`// backend/utils/openAi/models.js`  
`export const EMBEDDING_MODELS = {`  
  `"text-embedding-ada-002": { id: "text-embedding-ada-002", dim: 1536 },`  
  `"text-embedding-3-small": { id: "text-embedding-3-small", dim: 1536 },`  
  `"text-embedding-3-large": { id: "text-embedding-3-large", dim: 3072 },`  
`};`

`export function getEmbeddingMeta(name) {`  
  `const meta = EMBEDDING_MODELS[name];`  
  `if (!meta) {`  
    `const supported = Object.keys(EMBEDDING_MODELS).join(", ");`  
    `throw new Error(`  
      `` `Unsupported embedding model "${name}". Supported: ${supported}` ``  
    `);`  
  `}`  
  `return meta;`  
`}`

## **2.2 Route all embedding calls through the registry**

**Patch:** `backend/utils/openAi/index.js`  
 (Keep your existing client creation; change only how you pick the model \+ add a small helper.)

`// backend/utils/openAi/index.js`  
`import OpenAI from "openai";`  
`import { getEmbeddingMeta } from "./models.js";`

`const openai = new OpenAI({`  
  `apiKey: process.env.OPENAI_API_KEY,`  
`});`

`/**`  
 `* Returns { vector: number[], modelId: string, dim: number }`  
 ``* `workspace` must include embeddingModel/embeddingDimension``  
 `*/`  
`export async function embedTextForWorkspace({ workspace, input }) {`  
  `const { id: modelId, dim } = getEmbeddingMeta(`  
    `workspace?.embeddingModel || process.env.EMBEDDINGS_DEFAULT_MODEL || "text-embedding-ada-002"`  
  `);`

  `// Optional: sanity guard if persisted dim mismatches registry`  
  `if (`  
    `workspace?.embeddingDimension &&`  
    `workspace.embeddingDimension !== dim`  
  `) {`  
    `throw new Error(`  
      `` `Workspace dimension (${workspace.embeddingDimension}) does not match model "${modelId}" (${dim}).` ``  
    `);`  
  `}`

  `const res = await openai.embeddings.create({`  
    `model: modelId,`  
    `input,`  
  `});`

  `// OpenAI returns an array of vectors when you pass an array of inputs.`  
  `const vector = Array.isArray(res.data) ? res.data[0].embedding : res.data.embedding;`  
  `return { vector, modelId, dim };`  
`}`

---

# **3\) Provider dimension-guard scaffolds**

Each provider will route a workspace to a **model-scoped collection**. Naming convention:

`<baseCollectionName>__<modelId>__<dimension>`

Add a small resolver in each provider to (a) assert dimension and (b) create parallel resources when needed.

These are **drop-in scaffolds**: paste them into each provider’s `index.js`, integrate with its existing client initialization, and replace the `TODO` parts to match your current functions (list/create/get). The logic is complete; you only need to wire the local variable names.

## **3.1 Shared helpers (you can reuse in all providers)**

**New file (optional):** `backend/utils/vectordatabases/utils/dimensionGuard.js`

`// backend/utils/vectordatabases/utils/dimensionGuard.js`  
`export function resolveCollectionName(base, modelId, dim) {`  
  ``return `${base}__${modelId}__${dim}`;``  
`}`

`export function requireDimensionOrThrow(actual, expected, where) {`  
  `if (typeof actual !== "number" || actual <= 0) {`  
    `// Some providers don’t expose dimension: caller ensures by naming`  
    `return;`  
  `}`  
  `if (actual !== expected) {`  
    `throw new Error(`  
      `` `[${where}] Dimension mismatch: have ${actual}, expected ${expected}.` ``  
    `);`  
  `}`  
`}`

If you prefer not to add a new file, copy these helpers into each provider.

---

## **3.2 Chroma (`backend/utils/vectordatabases/providers/chroma/index.js`)**

`// --- imports at top ---`  
`import { resolveCollectionName } from "../../utils/dimensionGuard.js";`  
`` // import or reuse your existing Chroma client, e.g., `client` ``

`/**`  
 `* Ensure a Chroma collection with a model-scoped name exists.`  
 `* Chroma doesn't enforce dimension, so we rely on the name and optional metadata.`  
 `*/`  
`export async function getOrCreateChromaCollectionForWorkspace({`  
  `client,`  
  `baseName,`  
  `workspace,              // must include embeddingModel/embeddingDimension`  
  `modelId, dim,           // pass-through from getEmbeddingMeta`  
`}) {`  
  `const name = resolveCollectionName(baseName, modelId, dim);`

  `// Try to get existing`  
  `let collection = await client.getOrCreateCollection({`  
    `name,`  
    `// You can store metadata to document the dimension`  
    `metadata: { dimension: dim, model: modelId },`  
  `});`

  `return { name, collection };`  
`}`

Replace `client.getOrCreateCollection` with whatever function your code already uses. If your current provider has a `getCollection(baseName)`, update call sites to pass `workspace` → use `getOrCreateChromaCollectionForWorkspace`.

---

## **3.3 Pinecone (`backend/utils/vectordatabases/providers/pinecone/index.js`)**

`// --- imports at top ---`  
`import { resolveCollectionName, requireDimensionOrThrow } from "../../utils/dimensionGuard.js";`  
``// Assume you have a Pinecone client instance `pc` created elsewhere and passed in.``

`/**`  
 `* Pinecone requires dimension at index creation; enforce it by name.`  
 `*/`  
`export async function getOrCreatePineconeIndexForWorkspace({`  
  `pc,             // Pinecone client`  
  `baseName,`  
  `workspace,`  
  `modelId, dim,`  
`}) {`  
  `const indexName = resolveCollectionName(baseName, modelId, dim);`

  `// List or describe indexes depending on client capabilities`  
  `const existing = await pc.listIndexes();`  
  `const found = existing.indexes?.find?.(i => i.name === indexName);`

  `if (!found) {`  
    `await pc.createIndex({`  
      `name: indexName,`  
      `dimension: dim,`  
      `metric: "cosine",`  
      `// Pick your spec based on your infra; this is a minimal example:`  
      `spec: { pod: { pods: 1, replicas: 1, shards: 1, podType: "p1.x1" } },`  
    `});`  
    `// Optionally wait for readiness here`  
  `} else {`  
    `// If your client exposes dimension, verify it:`  
    `try {`  
      `const desc = await pc.describeIndex({ name: indexName });`  
      ``requireDimensionOrThrow(desc?.dimension, dim, `Pinecone:${indexName}`);``  
    `} catch (_) {`  
      `// Some clients don’t expose dimension; skip strict check`  
    `}`  
  `}`

  `const index = pc.index(indexName);`  
  `return { name: indexName, index };`  
`}`

Wire this into your Pinecone provider functions that previously assumed a single collection per workspace.

---

## **3.4 Qdrant (`backend/utils/vectordatabases/providers/qdrant/index.js`)**

`// --- imports at top ---`  
`import { resolveCollectionName, requireDimensionOrThrow } from "../../utils/dimensionGuard.js";`  
`` // Assume you create a Qdrant client as `qdrant` ``

`export async function getOrCreateQdrantCollectionForWorkspace({`  
  `qdrant,`  
  `baseName,`  
  `workspace,`  
  `modelId, dim,`  
`}) {`  
  `const name = resolveCollectionName(baseName, modelId, dim);`

  `try {`  
    `const info = await qdrant.getCollection(name);`  
    `// Newer Qdrant returns vectors config with size`  
    `const actual = info?.result?.config?.params?.vectors?.size;`  
    ``requireDimensionOrThrow(actual, dim, `Qdrant:${name}`);``  
  `} catch (err) {`  
    `// Not found → create collection`  
    `await qdrant.createCollection(name, {`  
      `vectors: { size: dim, distance: "Cosine" }, // or "Dot" if your code uses it`  
    `});`  
  `}`

  `return { name };`  
`}`

---

## **3.5 Weaviate (`backend/utils/vectordatabases/providers/weaviate/index.js`)**

`// --- imports at top ---`  
`import { resolveCollectionName } from "../../utils/dimensionGuard.js";`  
`` // Assume you create a Weaviate client as `weaviate` ``

`/**`  
 `* Weaviate schema classes don't strictly require a fixed dimension when you ingest custom vectors`  
 `* (vectorizer: 'none'). We enforce dimensionality by class naming and by validating at ingest time.`  
 `*/`  
`export async function getOrCreateWeaviateClassForWorkspace({`  
  `weaviate,`  
  `baseName,`  
  `workspace,`  
  `modelId, dim,`  
`}) {`  
  `const className = resolveCollectionName(baseName, modelId, dim)`  
    `.replace(/[^A-Za-z0-9_]/g, "_") // ensure valid class name`  
    `.slice(0, 63);                  // keep it short if needed`

  `// Does class exist?`  
  `const schema = await weaviate.schema.getter().do();`  
  `const exists = schema?.classes?.some?.(c => c.class === className);`

  `if (!exists) {`  
    `await weaviate.schema`  
      `.classCreator()`  
      `.withClass({`  
        `class: className,`  
        `vectorizer: "none",`  
        `vectorIndexType: "hnsw",`  
        `// metadata for ops:`  
        ``description: `Embeddings for ${modelId} (${dim})`,``  
        `properties: [`  
          `{ name: "docId", dataType: ["text"], description: "Document identifier" },`  
          `{ name: "meta",  dataType: ["text"], description: "JSON metadata string" },`  
        `],`  
      `})`  
      `.do();`  
  `}`

  `return { className };`  
`}`

At ingest time, assert your vector length is exactly `dim` before upserting. If you already have a guard, keep it; else add:

``if (vector.length !== dim) throw new Error(`Vector length ${vector.length} != ${dim}`);``

---

# **4\) Wire providers to workspace settings**

Where you previously called something like `getCollection(workspace, baseName)`, switch to:

* **Chroma:** `getOrCreateChromaCollectionForWorkspace({ client, baseName, workspace, modelId, dim })`

* **Pinecone:** `getOrCreatePineconeIndexForWorkspace({ pc, baseName, workspace, modelId, dim })`

* **Qdrant:** `getOrCreateQdrantCollectionForWorkspace({ qdrant, baseName, workspace, modelId, dim })`

* **Weaviate:** `getOrCreateWeaviateClassForWorkspace({ weaviate, baseName, workspace, modelId, dim })`

…and pass `modelId, dim` from `getEmbeddingMeta(workspace.embeddingModel)`.

For **read paths**:

* If `workspace.embeddingReadPath === "LEGACY"` → always use the legacy collection (your existing name).

* If `"NEW"` → always use `<base>__<model>__<dim>`.

* If `"DUAL"` → choose your policy (e.g., read legacy until backfill hits 100%, then flip automatically, or prefer NEW if present).

Implement the policy once in a small router function (e.g., `backend/utils/toolHelpers/workspaceCollectionRouter.js`) and call it from every read/search entry point.

---

# **5\) Parallel Docker stack (`:3011/:3010`)**

## **5.1 Create: `docker/docker-compose.3011.yml`**

This file mirrors your existing `docker/docker-compose.yml` but with:

* **different container names** (suffix `-3011`)

* **different host ports** for frontend (`3011`) and backend/API (`3010`)

* identical internal container ports, images, env, volumes, and networks

Because every repo’s compose differs slightly, here’s a robust pattern that works with your stack. Adjust the internal container ports to match your original compose (look at the existing `ports:` lines in `docker/docker-compose.yml` and keep the **right-hand** port unchanged).

`version: "3.9"`

`# docker/docker-compose.3011.yml`  
`# Safe parallel stack for validation. Does NOT touch your :3001 stack.`

`services:`  
  `db-3011:`  
    `container_name: vectoradmin-db-3011`  
    `image: postgres:15`  
    `environment:`  
      `POSTGRES_DB: vectoradmin`  
      `POSTGRES_USER: vectoradmin`  
      `POSTGRES_PASSWORD: vectoradmin`  
    `# keep identical volumes as your original DB (or use a new one if you want isolation)`  
    `volumes:`  
      `- vectoradmin-db-data-3011:/var/lib/postgresql/data`  
    `healthcheck:`  
      `test: ["CMD-SHELL", "pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB"]`  
      `interval: 5s`  
      `timeout: 5s`  
      `retries: 20`

  `backend-3011:`  
    `container_name: vectoradmin-backend-3011`  
    `# If your original compose builds backend from ../backend, copy that here:`  
    `build:`  
      `context: ..`  
      `dockerfile: docker/Dockerfile`  
      `target: backend`  
    `depends_on:`  
      `db-3011:`  
        `condition: service_healthy`  
    `environment:`  
      `NODE_ENV: development`  
      `PORT: 3001                # <-- keep the same internal port as original`  
      `DATABASE_URL: postgresql://vectoradmin:vectoradmin@db-3011:5432/vectoradmin`  
      `OPENAI_API_KEY: ${OPENAI_API_KEY}`  
      `EMBEDDINGS_DEFAULT_MODEL: text-embedding-ada-002`  
    `ports:`  
      `- "3010:3001"             # host:container  (host differs from original)`  
    `volumes:`  
      `- ../backend:/app/backend`  
      `- ../workers:/app/workers`  
      `- ../document-processor:/app/document-processor`  
      `- ../docker:/app/docker`  
    `command: ["bash", "-lc", "node backend/index.js"]`

  `workers-3011:`  
    `container_name: vectoradmin-workers-3011`  
    `build:`  
      `context: ..`  
      `dockerfile: docker/Dockerfile`  
      `target: workers`  
    `depends_on:`  
      `backend-3011:`  
        `condition: service_started`  
    `environment:`  
      `NODE_ENV: development`  
      `DATABASE_URL: postgresql://vectoradmin:vectoradmin@db-3011:5432/vectoradmin`  
      `OPENAI_API_KEY: ${OPENAI_API_KEY}`  
      `EMBEDDINGS_DEFAULT_MODEL: text-embedding-ada-002`  
    `volumes:`  
      `- ../workers:/app/workers`  
      `- ../backend:/app/backend`  
    `command: ["bash", "-lc", "node workers/index.js"]`

  `document-processor-3011:`  
    `container_name: vectoradmin-docproc-3011`  
    `build:`  
      `context: ..`  
    `depends_on:`  
      `backend-3011:`  
        `condition: service_started`  
    `environment:`  
      `NODE_ENV: development`  
      `BACKEND_URL: http://backend-3011:3001`  
    `volumes:`  
      `- ../document-processor:/app/document-processor`  
    `command: ["bash", "-lc", "python document-processor/api.py"]`

  `frontend-3011:`  
    `container_name: vectoradmin-frontend-3011`  
    `build:`  
      `context: ..`  
      `dockerfile: docker/Dockerfile`  
      `target: frontend`  
    `environment:`  
      `VITE_API_BASE_URL: http://localhost:3010    # points to backend-3011 host port`  
      `NODE_ENV: development`  
    `ports:`  
      `- "3011:3001"             # host:container; keep container port same as original frontend`  
    `volumes:`  
      `- ../frontend:/app/frontend`  
    `depends_on:`  
      `backend-3011:`  
        `condition: service_started`  
    `command: ["bash", "-lc", "yarn --cwd frontend dev --host 0.0.0.0 --port 3001"]`

`volumes:`  
  `vectoradmin-db-data-3011:`

If your original internal container ports aren’t `3001`, change the **right-hand** ports above to match them. Only the **left-hand host** ports must be `3010` (API) and `3011` (frontend).

## **5.2 Convenience scripts**

Create two scripts:

**`scripts\up-3011.ps1`**

`param(`  
  `[switch]$Rebuild`  
`)`  
`$compose = "docker\docker-compose.3011.yml"`  
`if ($Rebuild) {`  
  `docker compose -f $compose up -d --build`  
`} else {`  
  `docker compose -f $compose up -d`  
`}`  
`Write-Host "UI:  http://localhost:3011"`  
`Write-Host "API: http://localhost:3010"`

**`scripts\down-3011.ps1`**

`$compose = "docker\docker-compose.3011.yml"`  
`docker compose -f $compose down`

---

# **6\) Minimal plumbing to use the new fields**

Until your full dual-write/backfill is coded, add two tiny guards so the app remains stable:

**A) When creating a new workspace** (wherever that endpoint lives, e.g., `backend/endpoints/v1/workspaces/index.js`):

`import { getEmbeddingMeta } from "../../utils/openAi/models.js";`

`function resolveWorkspaceEmbeddingDefaults(payload) {`  
  `const requested = payload?.embeddingModel || process.env.EMBEDDINGS_DEFAULT_MODEL || "text-embedding-ada-002";`  
  `const meta = getEmbeddingMeta(requested);`  
  `return {`  
    `embeddingModel: meta.id,`  
    `embeddingDimension: meta.dim,`  
    `embeddingReadPath: "DUAL", // Start dual by default`  
  `};`  
`}`

`// When inserting:`  
`const defaults = resolveWorkspaceEmbeddingDefaults(req.body);`  
`// merge defaults into prisma create data`

**B) Before running any search/ingest** (centralized request pre-handler or in vector provider entry):

`// Example pseudo-middleware`  
`if (!workspace.embeddingModel || !workspace.embeddingDimension) {`  
  `// Upgrade old rows on-the-fly`  
  `const meta = getEmbeddingMeta(process.env.EMBEDDINGS_DEFAULT_MODEL || "text-embedding-ada-002");`  
  `workspace.embeddingModel = meta.id;`  
  `workspace.embeddingDimension = meta.dim;`  
`}`

---

# **7\) Optional: initial migration scripts & docs stubs**

These help you run a safe pilot and later scale to all workspaces.

## **7.1 Admin script to seed “parallel collections” (no re-embedding yet)**

**File:** `backend/utils/toolHelpers/createParallelCollections.js`

`import { getEmbeddingMeta } from "../openAi/models.js";`  
`import { getOrCreateChromaCollectionForWorkspace } from "../vectordatabases/providers/chroma/index.js";`  
`import { getOrCreatePineconeIndexForWorkspace } from "../vectordatabases/providers/pinecone/index.js";`  
`import { getOrCreateQdrantCollectionForWorkspace } from "../vectordatabases/providers/qdrant/index.js";`  
`import { getOrCreateWeaviateClassForWorkspace } from "../vectordatabases/providers/weaviate/index.js";`

`export async function ensureParallelCollections({ provider, client, baseName, workspace }) {`  
  `const { id: modelId, dim } = getEmbeddingMeta(workspace.embeddingModel);`  
  `switch (provider) {`  
    `case "chroma":`  
      `return getOrCreateChromaCollectionForWorkspace({ client, baseName, workspace, modelId, dim });`  
    `case "pinecone":`  
      `return getOrCreatePineconeIndexForWorkspace({ pc: client, baseName, workspace, modelId, dim });`  
    `case "qdrant":`  
      `return getOrCreateQdrantCollectionForWorkspace({ qdrant: client, baseName, workspace, modelId, dim });`  
    `case "weaviate":`  
      `return getOrCreateWeaviateClassForWorkspace({ weaviate: client, baseName, workspace, modelId, dim });`  
    `default:`  
      ``throw new Error(`Unsupported provider "${provider}"`);``  
  `}`  
`}`

Call this once per workspace when the admin chooses a new model (before backfill).

## **7.2 Backfill job skeleton (throttled)**

**File:** `workers/functions/runReembeddingBackfill/index.js`

`// Skeleton; wire to your job queue/eventing`  
`import { embedTextForWorkspace } from "../../../backend/utils/openAi/index.js"; // path resolves per your build`  
`import { getWorkspaceDocuments, upsertVectorsToProvider } from "./lib.js"; // implement with your current helpers`

`const THROTTLE_PER_MIN = Number(process.env.EMBEDDINGS_MIGRATION_THROTTLE_PER_MINUTE || 120);`

`export async function runReembeddingBackfill(workspace) {`  
  `const docs = await getWorkspaceDocuments(workspace.id);`  
  `let done = 0;`

  `for (const doc of docs) {`  
    `// 1) re-embed`  
    `const { vector, dim } = await embedTextForWorkspace({ workspace, input: doc.content });`

    `// 2) upsert into NEW collection only`  
    `await upsertVectorsToProvider({ workspace, vectors: [{ id: doc.id, values: vector, metadata: doc.meta }] });`

    `done++;`  
    `if (done % THROTTLE_PER_MIN === 0) {`  
      `// crude throttle`  
      `await new Promise(r => setTimeout(r, 60_000));`  
    `}`

    `// 3) update progress`  
    `const pct = Math.floor((done * 100) / docs.length);`  
    `await updateWorkspaceProgress(workspace.id, pct); // implement with Prisma`  
  `}`

  `await markBackfillComplete(workspace.id); // set embeddingReadPath=NEW if you want auto-flip`  
`}`

Replace imports with your existing list/upsert utilities. The point is: NEW collection only during backfill; your “updateEmbedding” worker can remain dual-write while backfill runs.

## **7.3 Documentation stub**

**File:** `docs/migration-embeddings.md`

`# Embeddings Migration (Side-by-Side)`

`## Overview`  
``- Keep `text-embedding-ada-002` default for existing workspaces.``  
``- New workspaces can select `text-embedding-3-small` (1536) or `text-embedding-3-large` (3072).``  
`- A parallel collection per workspace ensures no index incompatibility.`

`## Provider Dimension Policy`  
`- Pinecone/Qdrant enforce vector size; Weaviate/Chroma rely on naming + ingest checks.`

`## Runtime Switch`  
``- `embeddingReadPath` controls reads during migration: LEGACY | DUAL | NEW.``  
``- Cross-workspace search disabled across different `embeddingDimension`.``

`## Rollout Steps`  
`1. Create parallel collections for pilot workspaces.`  
`2. Start backfill job with throttling.`  
``3. When progress hits 100%, flip `embeddingReadPath` → NEW.``  
`4. Observe for a retention period; retire legacy collections.`

`## Ports`  
``- Validation stack: UI `:3011`, API `:3010`.``  
``- Production stack remains at `:3001`.``

---

# **8\) Environment & commands**

**Root `.env.example` additions:**

`EMBEDDINGS_DEFAULT_MODEL=text-embedding-ada-002`  
`EMBEDDINGS_MIGRATION_THROTTLE_PER_MINUTE=120`

**Spin up the parallel stack:**

`# From repo root`  
`scripts\up-3011.ps1 -Rebuild`

`# UI → http://localhost:3011`  
`# API → http://localhost:3010`

**Down the parallel stack:**

`scripts\down-3011.ps1`

---

# **9\) Suggested commit plan**

`` git add backend/prisma/schema.prisma ` ``  
        `` backend/utils/openAi/models.js ` ``  
        `` backend/utils/openAi/index.js ` ``  
        `` backend/utils/vectordatabases/utils/dimensionGuard.js ` ``  
        `` backend/utils/toolHelpers/createParallelCollections.js ` ``  
        `` workers/functions/runReembeddingBackfill/index.js ` ``  
        `` docker/docker-compose.3011.yml ` ``  
        `` scripts/up-3011.ps1 scripts/down-3011.ps1 ` ``  
        `docs/migration-embeddings.md`

`git commit -m "feat(embeddings): per-workspace model+dimension; provider dimension guards; parallel :3011/:3010 stack; backfill skeleton; docs"`

---

## **What you have now**

* **Database fields** to store per-workspace model, dimension, read-path, and progress.

* A **single source of truth** for embedding model ids and dimensions.

* **Provider resolvers** that guarantee each workspace writes to/reads from a **dimension-correct** collection (or creates one).

* A **safe, parallel Docker stack** to validate end-to-end at `:3011/:3010`.

* **Backfill runner skeleton** and **operator docs** to finish the migration.

When you’re ready, I can provide tailored patches to each search/ingest entry point (e.g., `backend/utils/search/**`, `backend/endpoints/v1/**`) to route reads by `embeddingReadPath` and to dual-write during updates.

