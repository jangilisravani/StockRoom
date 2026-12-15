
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

    console.log("PASS: Two companies created.");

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

    console.log("PASS: Items created for both companies.");

    // Test 1: Create the first item code
    await prisma.itemVariant.create({
      data: {
        companyId: companyA.id,
        itemId: itemA.id,
        itemCode: "TEST-001",
      },
    });

    console.log("PASS: First item code created.");

    // Test 2: Duplicate code in the same company must fail
    try {
      await prisma.itemVariant.create({
        data: {
          companyId: companyA.id,
          itemId: itemA.id,
          itemCode: "TEST-001",
        },
      });

      throw new Error("FAIL: Duplicate item code was accepted.");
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

    // Test 4: Company A cannot reference Company B's item
    try {
      await prisma.itemVariant.create({
        data: {
          companyId: companyA.id,
          itemId: itemB.id,
          itemCode: "TEST-CROSS-001",
        },
      });

      throw new Error("FAIL: Cross-company item reference was accepted.");
    } catch (error: any) {
      if (error.code === "P2003") {
        console.log("PASS: Cross-company item reference rejected.");
      } else {
        throw error;
      }
    }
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
