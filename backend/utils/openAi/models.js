// CJS module for embedding models metadata
const EMBEDDING_MODELS = {
  "text-embedding-ada-002": { id: "text-embedding-ada-002", dim: 1536, provider: "openai" },
  "text-embedding-3-small": { id: "text-embedding-3-small", dim: 1536, provider: "openai" },
  "text-embedding-3-large": { id: "text-embedding-3-large", dim: 3072, provider: "openai" },
};

function getEmbeddingMeta(name) {
  const meta = EMBEDDING_MODELS[name];
  if (!meta) {
    const supported = Object.keys(EMBEDDING_MODELS).join(", ");
    throw new Error(`Unsupported embedding model "${name}". Supported: ${supported}`);
  }
  return meta;
}

module.exports = { EMBEDDING_MODELS, getEmbeddingMeta };
