// Backfill skeleton (CJS)
const { embedTextForWorkspace } = require("../../../backend/utils/openAi/index");

const THROTTLE_PER_MIN = Number(process.env.EMBEDDINGS_MIGRATION_THROTTLE_PER_MINUTE || 120);

async function runReembeddingBackfill(workspace, { listDocs, upsertNew, updateProgress, onDone } = {}) {
  const docs = (await listDocs?.(workspace.id)) || [];
  let done = 0;

  for (const d of docs) {
    const { vector } = await embedTextForWorkspace({ workspace, input: d.content });
    await upsertNew?.({ workspace, id: d.id, values: vector, metadata: d.meta });
    done++;
    if (done % THROTTLE_PER_MIN === 0) await new Promise((r) => setTimeout(r, 60_000));
    const pct = docs.length ? Math.floor((done * 100) / docs.length) : 100;
    await updateProgress?.(workspace.id, pct);
  }
  await onDone?.(workspace.id);
}

module.exports = { runReembeddingBackfill };
