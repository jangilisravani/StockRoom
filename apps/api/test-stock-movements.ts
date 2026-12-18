import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { after, test } from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { configureLocalEnvironment } from "@stockroom/database/environment";
import type { PrismaClient } from "@stockroom/database";

configureLocalEnvironment();

const { PrismaClient: PrismaClientConstructor } = await import("@stockroom/database");
const { createStockMovementRouter } = await import("./src/routes/stockMovements.js");
const testSchemaName = `stock_movement_test_${crypto.randomUUID().replace(/-/g, "")}`;
const databaseUrl = new URL(process.env.DATABASE_URL!);
const testDatabaseUrl = new URL(databaseUrl);
testDatabaseUrl.searchParams.set("schema", testSchemaName);
const testDirectory = dirname(fileURLToPath(import.meta.url));
const prismaScript = resolve(testDirectory, "../../packages/database/scripts/prisma.mjs");
const prismaSchema = resolve(testDirectory, "../../packages/database/prisma/schema.prisma");
const adminPrisma = new PrismaClientConstructor();

await adminPrisma.$executeRawUnsafe(`CREATE SCHEMA "${testSchemaName}"`);
const migrationResult = spawnSync(
  process.execPath,
  [prismaScript, "migrate", "deploy", "--schema", prismaSchema],
  {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl.toString() },
    stdio: "inherit"
  }
);

if (migrationResult.error || migrationResult.status !== 0) {
  await adminPrisma.$executeRawUnsafe(`DROP SCHEMA "${testSchemaName}" CASCADE`);
  await adminPrisma.$disconnect();
  throw migrationResult.error ?? new Error("Could not migrate stock movement test schema");
}

const prisma = new PrismaClientConstructor({
  datasources: { db: { url: testDatabaseUrl.toString() } }
});

after(async () => {
  await prisma.$disconnect();
  await adminPrisma.$executeRawUnsafe(`DROP SCHEMA "${testSchemaName}" CASCADE`);
  await adminPrisma.$disconnect();
});

type StockDatabase = Pick<
  PrismaClient,
  "company" | "site" | "item" | "location" | "stockMovement"
>;

async function createFixture(database: StockDatabase) {
  const company = await database.company.create({
    data: { name: `Ledger test ${crypto.randomUUID()}` }
  });
  const site = await database.site.create({
    data: { name: "Ledger test site", companyId: company.id }
  });
  const location = await database.location.create({
    data: { name: "Ledger test location", siteId: site.id }
  });
  const item = await database.item.create({
    data: { companyId: company.id, itemName: "Ledger test item" }
  });

  return { company, location, item };
}

async function listen(app: Express) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");

  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`
  };
}

async function close(server: ReturnType<Express["listen"]>) {
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()));
  });
}

function createTestApp(router: ReturnType<typeof createStockMovementRouter>) {
  const app = express();
  app.use(express.json());
  app.use(router);
  return app;
}

async function createMovement(
  baseUrl: string,
  companyId: string,
  itemId: string,
  locationId: string,
  signedQuantity: string,
  movementType:
    | "OPENING_STOCK"
    | "RECEIPT"
    | "ISSUE"
    | "TRANSFER_IN"
    | "TRANSFER_OUT"
    | "ADJUSTMENT",
  extra: Record<string, unknown> = {}
) {
  return fetch(`${baseUrl}/api/v1/stock-movements`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-company-id": companyId
    },
    body: JSON.stringify({
      itemId,
      locationId,
      movementType,
      signedQuantity,
      ...extra
    })
  });
}

const rollbackMessage = "rollback stock movement test fixtures";

test("movement creation updates on-hand totals and exposes no mutation routes", async () => {
  await assert.rejects(
    prisma.$transaction(
      async transaction => {
        const fixture = await createFixture(transaction);
        const foreignFixture = await createFixture(transaction);
        const unauthenticated = await listen(
          createTestApp(createStockMovementRouter({ database: transaction }))
        );

        try {
          const rejected = await createMovement(
            unauthenticated.baseUrl,
            fixture.company.id,
            fixture.item.id,
            fixture.location.id,
            "8.000",
            "RECEIPT"
          );
          assert.equal(rejected.status, 403);
          const deniedBalance = await fetch(
            `${unauthenticated.baseUrl}/api/v1/stock-on-hand?itemId=${fixture.item.id}`,
            { headers: { "x-company-id": fixture.company.id } }
          );
          assert.equal(deniedBalance.status, 403);
        } finally {
          await close(unauthenticated.server);
        }

        const startedAt = Date.now();
        const authenticated = await listen(
          createTestApp(
            createStockMovementRouter({
              database: transaction,
              resolveAuthorizedActorRef: (_request, companyId) =>
                companyId === fixture.company.id
                  ? "test-auth:ledger-user"
                  : null
            })
          )
        );

        try {
          const receipt = await createMovement(
            authenticated.baseUrl,
            fixture.company.id,
            fixture.item.id,
            fixture.location.id,
            "8.250",
            "OPENING_STOCK",
            {
              actorRef: "attacker-controlled",
              createdAt: "2000-01-01T00:00:00.000Z"
            }
          );
          assert.equal(receipt.status, 201);
          const receiptBody = await receipt.json();
          assert.equal(receiptBody.actorRef, "test-auth:ledger-user");
          assert.ok(Number.isFinite(Date.parse(receiptBody.createdAt)));
          assert.ok(Date.parse(receiptBody.createdAt) >= startedAt);

          const issue = await createMovement(
            authenticated.baseUrl,
            fixture.company.id,
            fixture.item.id,
            fixture.location.id,
            "-2.125",
            "ISSUE"
          );
          assert.equal(issue.status, 201);

          for (const [type, quantity] of [
            ["OPENING_STOCK", "-1.000"],
            ["RECEIPT", "-1.000"],
            ["ISSUE", "1.000"],
            ["TRANSFER_IN", "-1.000"],
            ["TRANSFER_OUT", "1.000"],
            ["RECEIPT", "0.000"],
            ["RECEIPT", "1.0000"]
          ] as const) {
            const invalid = await createMovement(
              authenticated.baseUrl,
              fixture.company.id,
              fixture.item.id,
              fixture.location.id,
              quantity,
              type
            );
            assert.equal(invalid.status, 400, `${type} ${quantity} should be rejected`);
          }

          for (const [type, quantity] of [
            ["TRANSFER_IN", "1.000"],
            ["TRANSFER_OUT", "-1.000"],
            ["ADJUSTMENT", "1.000"],
            ["ADJUSTMENT", "-1.000"]
          ] as const) {
            const valid = await createMovement(
              authenticated.baseUrl,
              fixture.company.id,
              fixture.item.id,
              fixture.location.id,
              quantity,
              type
            );
            assert.equal(valid.status, 201, `${type} ${quantity} should be accepted`);
          }

          const crossCompanyItem = await createMovement(
            authenticated.baseUrl,
            fixture.company.id,
            foreignFixture.item.id,
            fixture.location.id,
            "1.000",
            "RECEIPT"
          );
          assert.equal(crossCompanyItem.status, 404);

          const crossCompanyLocation = await createMovement(
            authenticated.baseUrl,
            fixture.company.id,
            fixture.item.id,
            foreignFixture.location.id,
            "1.000",
            "RECEIPT"
          );
          assert.equal(crossCompanyLocation.status, 404);

          const unauthorizedForeignMovements = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-movements`,
            { headers: { "x-company-id": foreignFixture.company.id } }
          );
          assert.equal(unauthorizedForeignMovements.status, 403);
          const unauthorizedForeignBalance = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-on-hand?itemId=${foreignFixture.item.id}`,
            { headers: { "x-company-id": foreignFixture.company.id } }
          );
          assert.equal(unauthorizedForeignBalance.status, 403);

          const balanceResponse = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-on-hand?itemId=${fixture.item.id}&locationId=${fixture.location.id}`,
            { headers: { "x-company-id": fixture.company.id } }
          );
          assert.equal(balanceResponse.status, 200);
          const balanceBody = await balanceResponse.json();
          assert.equal(balanceBody.itemId, fixture.item.id);
          assert.equal(balanceBody.locationId, fixture.location.id);
          assert.equal(balanceBody.onHand, "6.125");

          const listResponse = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-movements?itemId=${fixture.item.id}&locationId=${fixture.location.id}`,
            { headers: { "x-company-id": fixture.company.id } }
          );
          assert.equal(listResponse.status, 200);
          const listBody = await listResponse.json();
          assert.equal(listBody.items.length, 6);

          const firstPageResponse = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-movements?itemId=${fixture.item.id}&locationId=${fixture.location.id}&limit=2`,
            { headers: { "x-company-id": fixture.company.id } }
          );
          assert.equal(firstPageResponse.status, 200);
          const firstPage = await firstPageResponse.json();
          assert.equal(firstPage.items.length, 2);
          assert.ok(firstPage.nextCursor);

          const pagedIds = firstPage.items.map(
            (movement: { id: string }) => movement.id
          );
          let cursor = firstPage.nextCursor as string | null;
          while (cursor) {
            const pageResponse = await fetch(
              `${authenticated.baseUrl}/api/v1/stock-movements?itemId=${fixture.item.id}&locationId=${fixture.location.id}&limit=2&cursor=${cursor}`,
              { headers: { "x-company-id": fixture.company.id } }
            );
            assert.equal(pageResponse.status, 200);
            const page = await pageResponse.json();
            pagedIds.push(
              ...page.items.map((movement: { id: string }) => movement.id)
            );
            cursor = page.nextCursor;
          }
          assert.equal(pagedIds.length, 6);
          assert.equal(new Set(pagedIds).size, 6);

          const movementId = listBody.items[0].id;
          const updateResponse = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-movements/${movementId}`,
            {
              method: "PATCH",
              headers: {
                "content-type": "application/json",
                "x-company-id": fixture.company.id
              },
              body: JSON.stringify({ signedQuantity: "100.000" })
            }
          );
          assert.equal(updateResponse.status, 404);

          const deleteResponse = await fetch(
            `${authenticated.baseUrl}/api/v1/stock-movements/${movementId}`,
            {
              method: "DELETE",
              headers: { "x-company-id": fixture.company.id }
            }
          );
          assert.equal(deleteResponse.status, 404);
        } finally {
          await close(authenticated.server);
        }

        throw new Error(rollbackMessage);
      },
      { timeout: 30_000 }
    ),
    error => error instanceof Error && error.message === rollbackMessage
  );
});

test("concurrent issues cannot make a location balance negative", async () => {
  const fixture = await createFixture(prisma);
  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "5.000",
      actorRef: "test-auth:ledger-user"
    }
  });

  const results = await Promise.allSettled(
    ["-4.000", "-4.000"].map(signedQuantity =>
      prisma.stockMovement.create({
        data: {
          companyId: fixture.company.id,
          itemId: fixture.item.id,
          locationId: fixture.location.id,
          movementType: "ISSUE",
          signedQuantity,
          actorRef: "test-auth:ledger-user"
        }
      })
    )
  );

  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);

  const balance = await prisma.stockMovement.aggregate({
    where: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id
    },
    _sum: { signedQuantity: true }
  });
  assert.equal(balance._sum.signedQuantity?.toFixed(3), "1.000");
});

test("API rejects a movement that would make stock negative", async () => {
  const fixture = await createFixture(prisma);
  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "5.000",
      actorRef: "test-auth:ledger-user"
    }
  });

  const server = await listen(
    createTestApp(
      createStockMovementRouter({
        database: prisma,
        resolveAuthorizedActorRef: (_request, companyId) =>
          companyId === fixture.company.id ? "test-auth:ledger-user" : null
      })
    )
  );

  try {
    const excessiveIssue = await createMovement(
      server.baseUrl,
      fixture.company.id,
      fixture.item.id,
      fixture.location.id,
      "-6.000",
      "ISSUE"
    );
    assert.equal(excessiveIssue.status, 409);

    const balance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: fixture.location.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(balance._sum.signedQuantity?.toFixed(3), "5.000");
  } finally {
    await close(server.server);
  }
});

for (const mutation of ["update", "delete", "truncate"] as const) {
  test(`database trigger rejects stock movement ${mutation}`, async () => {
    await assert.rejects(
      prisma.$transaction(async transaction => {
        const fixture = await createFixture(transaction);
        const movement = await transaction.stockMovement.create({
          data: {
            companyId: fixture.company.id,
            itemId: fixture.item.id,
            locationId: fixture.location.id,
            movementType: "RECEIPT",
            signedQuantity: "1.000",
            actorRef: "test-auth:ledger-user"
          }
        });

        if (mutation === "update") {
          await transaction.stockMovement.update({
            where: { id: movement.id },
            data: { signedQuantity: "2.000" }
          });
        } else if (mutation === "delete") {
          await transaction.stockMovement.delete({
            where: { id: movement.id }
          });
        } else {
          await transaction.$executeRaw`TRUNCATE TABLE "stock_movements"`;
        }
      }),
      error =>
        error instanceof Error && /append-only/i.test(error.message)
    );
  });
}

test("database rejects a movement whose location belongs to another company", async () => {
  await assert.rejects(
    prisma.$transaction(async transaction => {
      const companyFixture = await createFixture(transaction);
      const foreignFixture = await createFixture(transaction);
      await transaction.stockMovement.create({
        data: {
          companyId: companyFixture.company.id,
          itemId: companyFixture.item.id,
          locationId: foreignFixture.location.id,
          movementType: "RECEIPT",
          signedQuantity: "1.000",
          actorRef: "test-auth:ledger-user"
        }
      });
    }),
    error =>
      error instanceof Error &&
      /location must belong to its company/i.test(error.message)
  );
});
