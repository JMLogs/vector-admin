// Ensure model-scoped collections/indices per provider (CJS)
const { getEmbeddingMeta } = require("../openAi/models");

async function ensureParallelCollections({ provider, client, baseName, workspace }) {
  getEmbeddingMeta(workspace.embeddingModel || "text-embedding-ada-002");
  switch (provider) {
    case "chroma":
      return require("../vectordatabases/providers/chroma/index").getOrCreateChromaCollectionForWorkspace({ client, baseName, workspace });
    case "pinecone":
      return require("../vectordatabases/providers/pinecone/index").getOrCreatePineconeIndexForWorkspace({ pc: client, baseName, workspace });
    case "qdrant":
      return require("../vectordatabases/providers/qdrant/index").getOrCreateQdrantCollectionForWorkspace({ qdrant: client, baseName, workspace });
    case "weaviate":
      return require("../vectordatabases/providers/weaviate/index").getOrCreateWeaviateClassForWorkspace({ client, baseName, workspace });
    default:
      throw new Error(`Unsupported provider "${provider}"`);
  }
}

module.exports = { ensureParallelCollections };
