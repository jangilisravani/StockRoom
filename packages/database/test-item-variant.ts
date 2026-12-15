
import { configureLocalEnvironment } from "./src/environment.js";

configureLocalEnvironment();

import { prisma } from "./src/index.js";

async function main() {
  let companyAId: string | undefined;
  let companyBId: string | undefined;
  let itemAId: string | undefined;
  let itemBId: string | undefined;

  try {
    // Step 1: Create two companies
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
          // Step 4: Same code in the same company must fail
    let duplicateRejected = false;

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
        duplicateRejected = true;
        console.log(
          "PASS: Duplicate code in the same company rejected."
        );
      } else {
        throw error;
      }
    }

    if (!duplicateRejected) {
      throw new Error(
        "FAIL: Duplicate item code was accepted in the same company."
      );
    }

    // Step 5: Same code in another company must succeed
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

    console.log("\nALL TESTS PASSED!");
  } finally {
    // Step 6: Delete temporary test records
    const companyIds = [companyAId, companyBId].filter(
      (id): id is string => Boolean(id)
    );

    const itemIds = [itemAId, itemBId].filter(
      (id): id is string => Boolean(id)
    );

    if (companyIds.length > 0) {
      await prisma.itemVariant.deleteMany({
        where: {
          companyId: { in: companyIds },
        },
      });
    }

    if (itemIds.length > 0) {
      await prisma.item.deleteMany({
        where: {
          id: { in: itemIds },
        },
      });
    }

    if (companyIds.length > 0) {
      await prisma.company.deleteMany({
        where: {
          id: { in: companyIds },
        },
      });
    }

    console.log("Temporary test records cleaned up.");

    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("TEST FAILED:", error);
  process.exitCode = 1;
});
