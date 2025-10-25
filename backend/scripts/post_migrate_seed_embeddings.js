// Seed legacy workspaces with defaults (CJS)
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  try {
    const result = await prisma.organization_workspaces.updateMany({
      data: {
        embeddingModel: "text-embedding-ada-002",
        embeddingDimension: 1536,
        embeddingReadPath: "DUAL",
      },
      where: {
        OR: [
          { embeddingModel: null },
          { embeddingDimension: null },
        ],
      },
    });
    console.log(`Seeded ${result.count} legacy workspaces with Ada/1536 and DUAL read path.`);
  } catch (e) {
    console.error("post_migrate_seed_embeddings", e);
  } finally {
    await prisma.$disconnect();
  }
}

main();
