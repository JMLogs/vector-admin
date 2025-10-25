# Embeddings Migration (Side-by-Side)

- Default legacy workspaces to ada-002 (1536) and DUAL read-path.
- Create model-scoped collections per provider; do not mix dimensions.
- Backfill NEW only; keep dual-write for live edits; flip reads at 100%.
- Require same dimension/provider/metric for cross-workspace search.
- Parallel stack: UI :3011, API :3010; separate DB volume.
- Rollback: set read-path to LEGACY and pause backfill.
