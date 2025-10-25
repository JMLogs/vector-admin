require('dotenv').config();
const fetch = (...args) => import('node-fetch').then(({default: f}) => f(...args));

const TPS = Number(process.env.EMBEDDINGS_MIGRATION_THROTTLE_PER_MINUTE || 120); // tokens/min throttle externalized if needed
const SPLAY_MS = 60000 / Math.max(TPS, 1);

async function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }
function jitter(ms){ return ms/2 + Math.random() * ms; }

async function runOnce({ apiBase = process.env.API_BASE || 'http://localhost:3010' } = {}) {
  // Pseudocode: call backend endpoints you expose for listing docs & writing NEW vectors.
  // 1) List workspaces eligible for backfill (embeddingReadPath=DUAL and progress<100)
  const wss = await (await fetch(`${apiBase}/api/internal/backfill/workspaces`)).json();
  for (const ws of wss) {
    // 2) Obtain resumable cursor from backend; backend should return next batch of docs needing NEW vectors
   let cursor = null;
    while (true) {
      const batch = await (await fetch(`${apiBase}/api/internal/backfill/next?workspaceId=${ws.id}&cursor=${encodeURIComponent(cursor||'')}`)).json();
      if (!batch?.items?.length) break;
      // 3) Ask backend to embed+write NEW only (backend uses embedTextForWorkspace and provider routes)
      const res = await (await fetch(`${apiBase}/api/internal/backfill/write`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ workspaceId: ws.id, items: batch.items })})).json();
      cursor = res?.cursor ?? cursor;
      await sleep(jitter(SPLAY_MS));
    }
    // 4) Mark workspace progress; backend calculates % and flips read path when 100% (or keeps until manual flip)
    await fetch(`${apiBase}/api/internal/backfill/complete?workspaceId=${ws.id}`, { method:'POST' });
  }
}

if (require.main === module) {
  runOnce().catch(e => { console.error(e); process.exit(1); });
}
module.exports = { runOnce };
