Embeddings v1 rollout

Overview
- Default model remains text-embedding-ada-002 (1536). Opt-in models: text-embedding-3-small (1536), text-embedding-3-large (3072).
- Per-workspace fields: embeddingModel, embeddingDimension, embeddingReadPath (LEGACY | DUAL | NEW). Indexed for fast routing.
- Collections/indices/classes are namespaced per model+dimension to avoid mixing.

Model registry
- Mapping: ada-002 → 1536, 3-small → 1536, 3-large → 3072.
- Helper getEmbeddingMeta(modelId) returns { id, dim }.

Naming scheme
- resolveCollectionName(base, modelId, dim) => base__modelId__d<dim>.
- Vector IDs include a model tag: docId:fragment:modelId.

Provider rules
- Pinecone: one index per dimension; cosine metric; immutable dimension check.
- Qdrant: vectors.size == dim; Cosine distance.
- Weaviate: vectorizer: none; HNSW; enforce vector length at ingest.
- Chroma: per-model collection name; explicit dimension check before ingest.

Dual-write and backfill
- New vectors are written to the NEW collection while legacy writes continue.
- Backfill keeps a resumable cursor in DB, throttled by QPS/tokens with exponential backoff + jitter.
- Workspace flips read-path via embeddingReadPath when progress is 100% (or stays DUAL until manual cutover).

Observability
- Counters: processed, done, errors, retries, tokens, p95 latency.
- Health: GET /health → { ok: true, ts }.
- Alert on 429/5xx during backfill.

Cutover & rollback
- Cutover: set embeddingReadPath = NEW per workspace after 100% backfill.
- Rollback: set embeddingReadPath = LEGACY to restore prior read path.
- Retirement window: operate DUAL until confident; then clean up legacy writes.

Acceptance
- Prisma fields + indexes present; post-migrate seed idempotent.
- Embedder is workspace-aware; registry centralizes model→dim.
- Providers guard dimensions and use per-workspace names.
- Workers include backfill scaffolds and model-tagged IDs for new writes.
- Frontend shows model/dim/read-path; cross-workspace mixed-dimension searches are disabled.
- Docker compose 3011 runs a parallel stack on distinct ports with health checks.
