// Resolve read targets and enforce cross-workspace compatibility (CJS)
const { getEmbeddingMeta } = require("../openAi/models");
const { resolveCollectionName } = require("../vectordatabases/utils/dimensionGuard");

// Returns { legacyName, newName, readTargetName, dim, modelId }
function resolveWorkspaceReadTargets({ baseName, workspace }) {
  const { id: modelId, dim } = getEmbeddingMeta(workspace.embeddingModel || "text-embedding-ada-002");
  const legacyName = baseName;
  const newName = resolveCollectionName(baseName, modelId, dim);

  let readTargetName = legacyName;
  if (workspace.embeddingReadPath === "NEW") readTargetName = newName;
  if (workspace.embeddingReadPath === "DUAL" && (workspace.backfillProgress ?? 0) >= 100) {
    readTargetName = newName;
  }
  return { legacyName, newName, readTargetName, dim, modelId };
}

// Throw if cross-workspace search mixes dimensions/providers/metrics.
function assertCrossWorkspaceCompatibility(workspaces, { provider, metric } = {}) {
  const dims = new Set(workspaces.map((w) => w.embeddingDimension || 1536));
  if (dims.size > 1) throw new Error("Cross-workspace search requires matching embedding dimensions.");
  // Optionally enforce same provider/metric if tracked per-workspace.
}

module.exports = { resolveWorkspaceReadTargets, assertCrossWorkspaceCompatibility };
