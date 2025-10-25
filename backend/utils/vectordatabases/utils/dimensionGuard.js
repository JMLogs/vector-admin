// Shared helpers for naming and dimension checks (CJS)
const crypto = require("crypto");
const { getEmbeddingMeta } = require("../../openAi/models");

// Namespaces/collections are scoped by model + dimension to avoid mixing
function resolveCollectionName(baseName, modelId, dim) {
  return `${baseName}__${String(modelId).replaceAll('-', '_')}__d${dim}`;
}

// Defensive check for insert/update paths
function assertVectorLength(values, expectedDim) {
  if (!Array.isArray(values) || values.length !== expectedDim) {
    const got = Array.isArray(values) ? values.length : "non-array";
    throw new Error(`Vector length ${got} != expected ${expectedDim}`);
  }
}

function requireDimensionOrThrow(actual, expected, where) {
  if (typeof actual === "number" && actual > 0 && actual !== expected) {
    throw new Error(`[${where}] Dimension mismatch: have ${actual}, expected ${expected}`);
  }
}

function vectorIdWithModelTag({ docId, fragment, modelId }) {
  const frag = fragment || crypto.randomUUID();
  return `${docId}:${frag}:${modelId}`;
}

module.exports = { resolveCollectionName, assertVectorLength, requireDimensionOrThrow, getEmbeddingMeta, vectorIdWithModelTag };
