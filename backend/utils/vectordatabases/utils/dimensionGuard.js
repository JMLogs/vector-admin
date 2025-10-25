// Shared helpers for naming and dimension checks (CJS)
function resolveCollectionName(base, modelId, dim) {
  return `${base}__${modelId}__${dim}`;
}

function requireDimensionOrThrow(actual, expected, where) {
  if (typeof actual === "number" && actual > 0 && actual !== expected) {
    throw new Error(`[${where}] Dimension mismatch: have ${actual}, expected ${expected}`);
  }
}

module.exports = { resolveCollectionName, requireDimensionOrThrow };
