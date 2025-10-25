// Seeds defaults for legacy rows; safe to re-run.
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

(async () => {
  const updated = await prisma.organization_workspaces.updateMany({
    where: {
      OR: [
        { embeddingModel: null },
        { embeddingDimension: null },
        { embeddingReadPath: null },
        { backfillProgress: null },
      ],
    },
    data: {
      embeddingModel: 'text-embedding-ada-002',
      embeddingDimension: 1536,
      embeddingReadPath: 'LEGACY',
      backfillProgress: 0,
    },
  });
  console.log(`Seeded legacy workspaces: ${updated.count}`);
})().catch(e => { console.error(e); process.exit(1); }).finally(()=>prisma.$disconnect());