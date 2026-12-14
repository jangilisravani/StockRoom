import { configureLocalEnvironment } from "./src/environment.js";

configureLocalEnvironment();

import { prisma } from "./src/index.js";

async function main() {
  let companyAId: string | undefined;
  let companyBId: string | undefined;
  let itemAId: string | undefined;
  let itemBId: string | undefined;

  try {
    // Create two companies
    const companyA = await prisma.company.create({
      data: { name: "Test Company A" },
    });
    companyAId = companyA.id;

    const companyB = await prisma.company.create({
      data: { name: "Test Company B" },
    });
    companyBId = companyB.id;

    // Create one item for each company
    const itemA = await prisma.item.create({
      data: {
        companyId: companyA.id,
        itemName: "Test Item A",
      },
    });
    itemAId = itemA.id;

    const itemB = await prisma.item.create({
      data: {
        companyId: companyB.id,
        itemName: "Test Item B",
      },
    });
    itemBId = itemB.id;

    // Test 1: Create the first item code
    await prisma.itemVariant.create({
      data: {
        companyId: companyA.id,
        itemId: itemA.id,
        itemCode: "TEST-001",
      },
    });

    console.log("PASS: First item code created.");

    // Test 2: Same code in the same company must fail
    try {
      await prisma.itemVariant.create({
        data: {
          companyId: companyA.id,
          itemId: itemA.id,
          itemCode: "TEST-001",
        },
      });

      console.log("FAIL: Duplicate item code was accepted.");
    } catch (error: any) {
      if (error.code === "P2002") {
        console.log("PASS: Duplicate code in the same company rejected.");
      } else {
        throw error;
      }
    }

    // Test 3: Same code in another company must succeed
    await prisma.itemVariant.create({
      data: {
        companyId: companyB.id,
        itemId: itemB.id,
        itemCode: "TEST-001",
      },
    });

    console.log("PASS: Same item code accepted in another company.");
  } finally {
    // Delete temporary test records
    if (companyAId && companyBId) {
      await prisma.itemVariant.deleteMany({
        where: {
          companyId: { in: [companyAId, companyBId] },
        },
      });
    }

    if (itemAId && itemBId) {
      await prisma.item.deleteMany({
        where: {
          id: { in: [itemAId, itemBId] },
        },
      });
    }

    if (companyAId && companyBId) {
      await prisma.company.deleteMany({
        where: {
          id: { in: [companyAId, companyBId] },
        },
      });
    }

    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});