const { Configuration, OpenAIApi } = require("openai"); const { getEmbeddingMeta } = require("./models");
class OpenAi {
  constructor(apiKey = "") {
    const config = new Configuration({ apiKey });
    const openai = new OpenAIApi(config);
    this.openai = openai;
  }

  async embedTextChunk(textChunk = "") {
    const {
      data: { data },
    } = await this.openai.createEmbedding({
      model: "text-embedding-ada-002",
      input: textChunk,
    });
    return data.length > 0 && data[0].hasOwnProperty("embedding")
      ? data[0].embedding
      : null;
  }

  async embedTextChunks(chunks = []) {
    const {
      data: { data },
    } = await this.openai.createEmbedding({
      model: "text-embedding-ada-002",
      input: chunks,
    });
    return data.length > 0 &&
      data.every((embd) => embd.hasOwnProperty("embedding"))
      ? data.map((embd) => embd.embedding)
      : null;
  }
}

async function embedTextForWorkspace({ workspace, input }) {
  const apiKey = process.env.OPENAI_API_KEY || "";
  const config = new Configuration({ apiKey });
  const openai = new OpenAIApi(config);
  const fallback = process.env.EMBEDDINGS_DEFAULT_MODEL || "text-embedding-ada-002";
  const { id: modelId, dim } = getEmbeddingMeta((workspace && workspace.embeddingModel) || fallback);
  if (workspace && workspace.embeddingDimension && workspace.embeddingDimension !== dim) {
    throw new Error(`Workspace dimension (${workspace.embeddingDimension}) != model "${modelId}" (${dim})`);
  }
  const { data } = await openai.createEmbedding({ model: modelId, input });
  const vec = Array.isArray(data?.data) && data.data.length > 0 ? data.data[0].embedding : null;
  if (!Array.isArray(vec) || vec.length !== dim) throw new Error(`Embedding length ${vec?.length} != expected ${dim}`);
  return { vector: vec, modelId, dim };
}

module.exports = {
  OpenAi,
  embedTextForWorkspace,
};
module.exports.getEmbeddingMeta = getEmbeddingMeta;
