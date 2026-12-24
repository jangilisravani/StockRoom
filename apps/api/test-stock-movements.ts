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
  | "company"
  | "site"
  | "item"
  | "location"
  | "stockMovement"
  | "stockTransfer"
  | "stockTransferLine"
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

function createTransferTestApp(
  router: ReturnType<typeof import("./src/routes/stockTransfers.js").createStockTransferRouter>
) {
  const app = express();
  app.use(express.json());
  app.use(router);
  return app;
}

async function createTransfer(
  baseUrl: string,
  companyId: string,
  sourceLocationId: string,
  destinationLocationId: string,
  lines: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {}
) {
  return fetch(`${baseUrl}/api/v1/stock-transfers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-company-id": companyId
    },
    body: JSON.stringify({ sourceLocationId, destinationLocationId, lines, ...extra })
  });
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

async function createTransferTestServer(companyId: string) {
  const { createStockTransferRouter } = await import("./src/routes/stockTransfers.js");
  return listen(createTransferTestApp(
    createStockTransferRouter({
      database: prisma,
      resolveAuthorizedActorRef: (_request, requestedCompanyId) =>
        requestedCompanyId === companyId ? "test-auth:transfer-user" : null
    })
  ));
}

async function createDispatchedTransferFixture() {
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Transfer guard destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Transfer guard destination", siteId: destinationSite.id }
  });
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

  const server = await createTransferTestServer(fixture.company.id);
  try {
    const createResponse = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      destination.id,
      [{ itemId: fixture.item.id, quantity: "1.000" }]
    );
    assert.equal(createResponse.status, 201);
    const transfer = await createResponse.json();
    const lineId = transfer.lines[0].id as string;
    const dispatchResponse = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transfer.id}/dispatch`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(dispatchResponse.status, 200);
    return {
      fixture,
      destination,
      server,
      transferId: transfer.id as string,
      lineId
    };
  } catch (error) {
    await close(server.server);
    throw error;
  }
}

function createSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function waitForDatabaseLock(pid: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const activity = await adminPrisma.$queryRaw<Array<{ wait_event_type: string | null }>>`
      SELECT wait_event_type
      FROM pg_stat_activity
      WHERE pid = ${pid}
    `;
    if (activity[0]?.wait_event_type === "Lock") {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Backend ${pid} did not enter a lock wait`);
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
        const reservedSourceRef = await createMovement(
          authenticated.baseUrl,
          fixture.company.id,
          fixture.item.id,
          fixture.location.id,
          "1.000",
          "RECEIPT",
          { sourceRef: "  stock-transfer:preclaimed" }
        );
        assert.equal(reservedSourceRef.status, 400);

          const receipt = await createMovement(
            authenticated.baseUrl,
            fixture.company.id,
            fixture.item.id,
            fixture.location.id,
            "8.250",
            "OPENING_STOCK",
            {
              sourceRef: "supplier-import:line-1",
              actorRef: "attacker-controlled",
              createdAt: "2000-01-01T00:00:00.000Z"
            }
          );
          assert.equal(receipt.status, 201);
          const receiptBody = await receipt.json();
          assert.equal(receiptBody.actorRef, "test-auth:ledger-user");
          assert.equal(receiptBody.sourceRef, "supplier-import:line-1");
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
          await transaction.stockMovement.create({
  data: {
    companyId: foreignFixture.company.id,
    itemId: foreignFixture.item.id,
    locationId: foreignFixture.location.id,
    movementType: "OPENING_STOCK",
    signedQuantity: "3.000",
    actorRef: "test-auth:foreign-ledger-user"
  }
});

const foreignAuthenticated = await listen(
  createTestApp(
    createStockMovementRouter({
      database: transaction,
      resolveAuthorizedActorRef: (_request, companyId) =>
        companyId === foreignFixture.company.id
          ? "test-auth:foreign-ledger-user"
          : null
    })
  )
);

try {
  const ownStock = await fetch(
    `${foreignAuthenticated.baseUrl}/api/v1/stock-on-hand?itemId=${foreignFixture.item.id}&locationId=${foreignFixture.location.id}`,
    { headers: { "x-company-id": foreignFixture.company.id } }
  );
  assert.equal(ownStock.status, 200);

  const otherCompanyStock = await fetch(
    `${foreignAuthenticated.baseUrl}/api/v1/stock-on-hand?itemId=${fixture.item.id}&locationId=${fixture.location.id}`,
    { headers: { "x-company-id": fixture.company.id } }
  );
  assert.equal(otherCompanyStock.status, 403);
} finally {
  await close(foreignAuthenticated.server);
}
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

test("database prevents changing a transfer route or skipping its workflow", async () => {
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Guarded transfer destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Guarded transfer destination", siteId: destinationSite.id }
  });
  const alternateSite = await prisma.site.create({
    data: { name: "Guarded transfer alternate", companyId: fixture.company.id }
  });
  const alternate = await prisma.location.create({
    data: { name: "Guarded transfer alternate", siteId: alternateSite.id }
  });
  const transfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: transfer.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });

  await assert.rejects(
    prisma.stockTransfer.update({
      where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } },
      data: { sourceLocationId: alternate.id }
    }),
    error => error instanceof Error && /identity and route are immutable/i.test(error.message)
  );
  await assert.rejects(
    prisma.stockTransfer.update({
      where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } },
      data: {
        status: "RECEIVED",
        receivedAt: new Date(),
        receivedByRef: "test-auth:transfer-user"
      }
    }),
    error => error instanceof Error && /invalid stock transfer state transition/i.test(error.message)
  );
});

test("stock transfer dispatch and receive move stock in two steps", async () => {
  const { createStockTransferRouter } = await import("./src/routes/stockTransfers.js");
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Transfer destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Transfer destination", siteId: destinationSite.id }
  });
  const foreignFixture = await createFixture(prisma);
  const secondItem = await prisma.item.create({
    data: { companyId: fixture.company.id, itemName: "Second transfer item" }
  });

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
  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: secondItem.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "2.500",
      actorRef: "test-auth:ledger-user"
    }
  });

  const app = createTransferTestApp(
    createStockTransferRouter({
      database: prisma,
      resolveAuthorizedActorRef: (_request, companyId) =>
        companyId === fixture.company.id ? "test-auth:transfer-user" : null
    })
  );
  const server = await listen(app);

  try {
    const inTransitBefore = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/in-transit`,
      { headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(inTransitBefore.status, 200);
    assert.deepEqual((await inTransitBefore.json()).items, []);

    const invalidSameLocation = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      fixture.location.id,
      [{ itemId: fixture.item.id, quantity: "1.000" }]
    );
    assert.equal(invalidSameLocation.status, 400);

    const invalidForeignLocation = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      foreignFixture.location.id,
      [{ itemId: fixture.item.id, quantity: "1.000" }]
    );
    assert.equal(invalidForeignLocation.status, 404);

    const invalidItem = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      destination.id,
      [{ itemId: foreignFixture.item.id, quantity: "1.000" }]
    );
    assert.equal(invalidItem.status, 404);

    const createdResponse = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      destination.id,
      [{
        itemId: fixture.item.id,
        quantity: "3.000",
        batchNumber: "BATCH-42",
        expiryDate: "2027-12-31",
        unitCost: "2.5000"
      }, {
        itemId: secondItem.id,
        quantity: "1.500"
      }],
      {
        createdByRef: "caller-controlled",
        dispatchedByRef: "caller-controlled",
        receivedByRef: "caller-controlled"
      }
    );
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.status, "DRAFT");
    assert.equal(created.createdByRef, "test-auth:transfer-user");
    const transferId = created.id as string;
    const lineId = created.lines.find(
      (line: { itemId: string }) => line.itemId === fixture.item.id
    ).id as string;

    const receiveBeforeDispatch = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transferId}/receive`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(receiveBeforeDispatch.status, 409);

    const dispatchResponse = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transferId}/dispatch`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-company-id": fixture.company.id
        },
        body: JSON.stringify({ actorRef: "caller-controlled" })
      }
    );
    assert.equal(dispatchResponse.status, 200);
    const dispatched = await dispatchResponse.json();
    assert.equal(dispatched.status, "DISPATCHED");
    assert.equal(dispatched.dispatchedByRef, "test-auth:transfer-user");
    assert.ok(dispatched.dispatchedAt);

    const duplicateDispatch = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transferId}/dispatch`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(duplicateDispatch.status, 409);

    const sourceBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: fixture.location.id
      },
      _sum: { signedQuantity: true }
    });
    const destinationBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: destination.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(sourceBalance._sum.signedQuantity?.toFixed(3), "2.000");
    assert.equal(destinationBalance._sum.signedQuantity, null);
    const secondSourceBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: secondItem.id,
        locationId: fixture.location.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(secondSourceBalance._sum.signedQuantity?.toFixed(3), "1.000");

    const inTransit = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/in-transit`,
      { headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(inTransit.status, 200);
    const inTransitBody = await inTransit.json();
    assert.equal(inTransitBody.items.length, 2);
    const inTransitLine = inTransitBody.items.find(
      (line: { id: string }) => line.id === lineId
    );
    assert.equal(inTransitLine.quantity, "3");
    assert.equal(inTransitLine.transfer.id, transferId);

    const receiveResponse = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transferId}/receive`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(receiveResponse.status, 200);
    const received = await receiveResponse.json();
    assert.equal(received.status, "RECEIVED");
    assert.equal(received.receivedByRef, "test-auth:transfer-user");
    assert.ok(received.receivedAt);

    const duplicateReceive = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${transferId}/receive`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(duplicateReceive.status, 409);

    const transitAfterReceive = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/in-transit`,
      { headers: { "x-company-id": fixture.company.id } }
    );
    assert.deepEqual((await transitAfterReceive.json()).items, []);

    const finalDestinationBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: destination.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(finalDestinationBalance._sum.signedQuantity?.toFixed(3), "3.000");
    const finalSecondDestinationBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: secondItem.id,
        locationId: destination.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(finalSecondDestinationBalance._sum.signedQuantity?.toFixed(3), "1.500");

    const ledgerMovements = await prisma.stockMovement.findMany({
      where: {
        companyId: fixture.company.id,
        sourceRef: {
          in: [
            `stock-transfer:${transferId}:line:${lineId}:out`,
            `stock-transfer:${transferId}:line:${lineId}:in`
          ]
        }
      },
      orderBy: { movementType: "asc" }
    });
    assert.equal(ledgerMovements.length, 2);
    assert.deepEqual(
      new Set(ledgerMovements.map(movement => movement.movementType)),
      new Set(["TRANSFER_IN", "TRANSFER_OUT"])
    );
    assert.ok(ledgerMovements.every(movement =>
      movement.batchNumber === "BATCH-42" &&
      movement.expiryDate?.toISOString().slice(0, 10) === "2027-12-31" &&
      movement.unitCost?.toFixed(4) === "2.5000"
    ));
  } finally {
    await close(server.server);
  }
});

test("dispatch failure rolls back every transfer movement and state change", async () => {
  const { createStockTransferRouter } = await import("./src/routes/stockTransfers.js");
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Atomic transfer destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Atomic transfer destination", siteId: destinationSite.id }
  });

  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "1.000",
      actorRef: "test-auth:ledger-user"
    }
  });

  const server = await listen(createTransferTestApp(
    createStockTransferRouter({
      database: prisma,
      resolveAuthorizedActorRef: () => "test-auth:transfer-user"
    })
  ));

  try {
    const createdResponse = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      destination.id,
      [
        { itemId: fixture.item.id, quantity: "0.500" },
        { itemId: fixture.item.id, quantity: "2.000" }
      ]
    );
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();

    const dispatch = await fetch(
      `${server.baseUrl}/api/v1/stock-transfers/${created.id}/dispatch`,
      { method: "POST", headers: { "x-company-id": fixture.company.id } }
    );
    assert.equal(dispatch.status, 409);

    const transfer = await prisma.stockTransfer.findUnique({
      where: { companyId_id: { companyId: fixture.company.id, id: created.id } },
      include: { lines: true }
    });
    assert.equal(transfer?.status, "DRAFT");

    const transferMovements = await prisma.stockMovement.count({
      where: { companyId: fixture.company.id, sourceRef: { startsWith: `stock-transfer:${created.id}:` } }
    });
    assert.equal(transferMovements, 0);

    const sourceBalance = await prisma.stockMovement.aggregate({
      where: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: fixture.location.id
      },
      _sum: { signedQuantity: true }
    });
    assert.equal(sourceBalance._sum.signedQuantity?.toFixed(3), "1.000");
  } finally {
    await close(server.server);
  }
});

test("concurrent dispatch and receive requests transition a transfer only once", async () => {
  const { createStockTransferRouter } = await import("./src/routes/stockTransfers.js");
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Concurrent transfer destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Concurrent transfer destination", siteId: destinationSite.id }
  });
  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "4.000",
      actorRef: "test-auth:ledger-user"
    }
  });

  const server = await listen(createTransferTestApp(
    createStockTransferRouter({
      database: prisma,
      resolveAuthorizedActorRef: () => "test-auth:transfer-user"
    })
  ));

  try {
    const createResponse = await createTransfer(
      server.baseUrl,
      fixture.company.id,
      fixture.location.id,
      destination.id,
      [{ itemId: fixture.item.id, quantity: "2.000" }]
    );
    assert.equal(createResponse.status, 201);
    const transfer = await createResponse.json();
    const headers = { "x-company-id": fixture.company.id };

    const dispatchResults = await Promise.all([
      fetch(`${server.baseUrl}/api/v1/stock-transfers/${transfer.id}/dispatch`, {
        method: "POST",
        headers
      }),
      fetch(`${server.baseUrl}/api/v1/stock-transfers/${transfer.id}/dispatch`, {
        method: "POST",
        headers
      })
    ]);
    assert.deepEqual(
      dispatchResults.map(result => result.status).sort(),
      [200, 409]
    );

    const receiveResults = await Promise.all([
      fetch(`${server.baseUrl}/api/v1/stock-transfers/${transfer.id}/receive`, {
        method: "POST",
        headers
      }),
      fetch(`${server.baseUrl}/api/v1/stock-transfers/${transfer.id}/receive`, {
        method: "POST",
        headers
      })
    ]);
    assert.deepEqual(
      receiveResults.map(result => result.status).sort(),
      [200, 409]
    );

    const linkedMovements = await prisma.stockMovement.findMany({
      where: {
        companyId: fixture.company.id,
        sourceRef: { startsWith: `stock-transfer:${transfer.id}:` }
      }
    });
    assert.equal(linkedMovements.length, 2);
  } finally {
    await close(server.server);
  }
});

test("stock transfer endpoints fail closed without an authorization resolver", async () => {
  const { createStockTransferRouter } = await import("./src/routes/stockTransfers.js");
  const server = await listen(createTransferTestApp(
    createStockTransferRouter({ database: prisma })
  ));
  const response = await fetch(
    `${server.baseUrl}/api/v1/stock-transfers/in-transit`,
    { headers: { "x-company-id": crypto.randomUUID() } }
  );
  assert.equal(response.status, 403);
  await close(server.server);
});

test("database rejects updates to a dispatched transfer line", async () => {
  const transfer = await createDispatchedTransferFixture();
  try {
    await assert.rejects(
      prisma.stockTransferLine.update({
        where: { id: transfer.lineId },
        data: { quantity: "2.000" }
      }),
      error => error instanceof Error && /can only change while the transfer is a draft/i.test(error.message)
    );
  } finally {
    await close(transfer.server.server);
  }
});

test("database allows edits and reassignment between draft transfer lines", async () => {
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Draft edit destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Draft edit destination", siteId: destinationSite.id }
  });
  const firstDraft = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  const secondDraft = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  const line = await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: firstDraft.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });

  await prisma.stockTransferLine.update({
    where: { id: line.id },
    data: { quantity: "2.000" }
  });
  await prisma.stockTransferLine.update({
    where: { id: line.id },
    data: { transferId: secondDraft.id }
  });

  const editedLine = await prisma.stockTransferLine.findUnique({
    where: { id: line.id }
  });
  assert.equal(editedLine?.transferId, secondDraft.id);
  assert.equal(editedLine?.quantity.toFixed(3), "2.000");
});

test("database prevents moving a line from a dispatched transfer to a draft transfer", async () => {
  const dispatched = await createDispatchedTransferFixture();
  try {
    const draftResponse = await createTransfer(
      dispatched.server.baseUrl,
      dispatched.fixture.company.id,
      dispatched.fixture.location.id,
      dispatched.destination.id,
      [{ itemId: dispatched.fixture.item.id, quantity: "1.000" }]
    );
    assert.equal(draftResponse.status, 201);
    const draft = await draftResponse.json();

    await assert.rejects(
      prisma.stockTransferLine.update({
        where: { id: dispatched.lineId },
        data: { transferId: draft.id }
      }),
      error => error instanceof Error && /can only change while the transfer is a draft/i.test(error.message)
    );
  } finally {
    await close(dispatched.server.server);
  }
});

test("database rejects deleting a line from a received transfer", async () => {
  const transfer = await createDispatchedTransferFixture();
  try {
    const receiveResponse = await fetch(
      `${transfer.server.baseUrl}/api/v1/stock-transfers/${transfer.transferId}/receive`,
      { method: "POST", headers: { "x-company-id": transfer.fixture.company.id } }
    );
    assert.equal(receiveResponse.status, 200);

    await assert.rejects(
      prisma.stockTransferLine.delete({ where: { id: transfer.lineId } }),
      error => error instanceof Error && /can only change while the transfer is a draft/i.test(error.message)
    );
  } finally {
    await close(transfer.server.server);
  }
});

test("database rejects truncating stock transfer lines", async () => {
  const transfer = await createDispatchedTransferFixture();
  try {
    await assert.rejects(
      prisma.$executeRaw`TRUNCATE TABLE "stock_transfer_lines"`,
      error => error instanceof Error && /stock transfer lines cannot be truncated/i.test(error.message)
    );
  } finally {
    await close(transfer.server.server);
  }
});

test("database prevents location and site reassignment that violates transfer company ownership", async () => {
  const fixture = await createFixture(prisma);
  const foreignFixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Location guard destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Location guard destination", siteId: destinationSite.id }
  });
  const transfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: transfer.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });

  await assert.rejects(
    prisma.location.update({
      where: { id: fixture.location.id },
      data: { siteId: foreignFixture.location.siteId }
    }),
    error => error instanceof Error && /location reassignment would violate stock transfer company ownership/i.test(error.message)
  );
  await assert.rejects(
    prisma.site.update({
      where: { id: fixture.location.siteId },
      data: { companyId: foreignFixture.company.id }
    }),
    error => error instanceof Error && /site reassignment would violate stock transfer company ownership/i.test(error.message)
  );

  const unreferencedLocation = await prisma.location.create({
    data: { name: "Unreferenced location", siteId: fixture.location.siteId }
  });
  await prisma.location.update({
    where: { id: unreferencedLocation.id },
    data: { siteId: foreignFixture.location.siteId }
  });
  const unreferencedSite = await prisma.site.create({
    data: { name: "Unreferenced site", companyId: fixture.company.id }
  });
  await prisma.site.update({
    where: { id: unreferencedSite.id },
    data: { companyId: foreignFixture.company.id }
  });
});

test("database rejects empty dispatches and receipt timestamps before dispatch", async () => {
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Transition guard destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Transition guard destination", siteId: destinationSite.id }
  });
  const emptyTransfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });

  await assert.rejects(
    prisma.stockTransfer.update({
      where: { companyId_id: { companyId: fixture.company.id, id: emptyTransfer.id } },
      data: {
        status: "DISPATCHED",
        dispatchedAt: new Date(),
        dispatchedByRef: "test-auth:transfer-user"
      }
    }),
    error => error instanceof Error && /at least one line before dispatch/i.test(error.message)
  );

  const transfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  const line = await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: transfer.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });
  const dispatchedAt = new Date(Date.now() + 60_000);
  await prisma.stockMovement.create({
    data: {
      companyId: fixture.company.id,
      itemId: fixture.item.id,
      locationId: fixture.location.id,
      movementType: "OPENING_STOCK",
      signedQuantity: "2.000",
      actorRef: "test-auth:ledger-user"
    }
  });
  await prisma.$transaction(async transaction => {
    await transaction.stockTransfer.update({
      where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } },
      data: {
        status: "DISPATCHED",
        dispatchedAt,
        dispatchedByRef: "test-auth:transfer-user"
      }
    });
    await transaction.stockMovement.create({
      data: {
        companyId: fixture.company.id,
        itemId: fixture.item.id,
        locationId: fixture.location.id,
        movementType: "TRANSFER_OUT",
        signedQuantity: line.quantity.negated(),
        actorRef: "test-auth:transfer-user",
        sourceRef: `stock-transfer:${transfer.id}:line:${line.id}:out`
      }
    });
  });

  await assert.rejects(
    prisma.stockTransfer.update({
      where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } },
      data: {
        status: "RECEIVED",
        receivedAt: new Date(),
        receivedByRef: "test-auth:transfer-user"
      }
    }),
    error => error instanceof Error && /invalid stock transfer state transition/i.test(error.message)
  );
});

test("concurrent site and location reassignment cannot break transfer ownership", async () => {
  const fixture = await createFixture(prisma);
  const foreignFixture = await createFixture(prisma);
  const targetSite = await prisma.site.create({
    data: { name: "Concurrent reassignment target", companyId: fixture.company.id }
  });
  const destinationSite = await prisma.site.create({
    data: { name: "Concurrent reassignment destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Concurrent reassignment destination", siteId: destinationSite.id }
  });
  const transfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: transfer.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });

  const siteUpdated = createSignal();
  const allowSiteCommit = createSignal();
  const siteUpdate = prisma.$transaction(async transaction => {
    await transaction.site.update({
      where: { id: targetSite.id },
      data: { companyId: foreignFixture.company.id }
    });
    siteUpdated.resolve();
    await allowSiteCommit.promise;
  });

  let locationUpdate: Promise<unknown> | undefined;
  try {
    await siteUpdated.promise;

    let resolveLocationPid!: (pid: number) => void;
    const locationPidReady = new Promise<number>(resolve => {
      resolveLocationPid = resolve;
    });
    locationUpdate = prisma.$transaction(async transaction => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`
        SELECT pg_backend_pid() AS pid
      `;
      resolveLocationPid(backend.pid);
      return transaction.location.update({
        where: { id: fixture.location.id },
        data: { siteId: targetSite.id }
      });
    });

    await waitForDatabaseLock(await locationPidReady);
    allowSiteCommit.resolve();
    await siteUpdate;
    await assert.rejects(
      locationUpdate,
      error => error instanceof Error &&
        /location reassignment would violate stock transfer company ownership/i.test(error.message)
    );

    const [persistedLocation, persistedSite] = await Promise.all([
      prisma.location.findUniqueOrThrow({ where: { id: fixture.location.id } }),
      prisma.site.findUniqueOrThrow({ where: { id: targetSite.id } })
    ]);
    assert.equal(persistedLocation.siteId, fixture.location.siteId);
    assert.equal(persistedSite.companyId, foreignFixture.company.id);
  } finally {
    allowSiteCommit.resolve();
    await siteUpdate.catch(() => undefined);
    await locationUpdate?.catch(() => undefined);
  }
});

test("database rejects direct inserts of dispatched or received transfers", async () => {
  const fixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Initial status guard destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Initial status guard destination", siteId: destinationSite.id }
  });

  for (const status of ["DISPATCHED", "RECEIVED"] as const) {
    await assert.rejects(
      prisma.stockTransfer.create({
        data: {
          companyId: fixture.company.id,
          sourceLocationId: fixture.location.id,
          destinationLocationId: destination.id,
          createdByRef: "test-auth:transfer-user",
          status,
          dispatchedAt: new Date(),
          dispatchedByRef: "test-auth:transfer-user",
          ...(status === "RECEIVED"
            ? {
                receivedAt: new Date(),
                receivedByRef: "test-auth:transfer-user"
              }
            : {})
        }
      }),
      error => error instanceof Error && /must be created as drafts/i.test(error.message)
    );
  }
});

test("database requires exact outbound ledger movements and rolls back failed dispatches", async () => {
  const fixture = await createFixture(prisma);
  const foreignFixture = await createFixture(prisma);
  const destinationSite = await prisma.site.create({
    data: { name: "Outbound ledger guard destination", companyId: fixture.company.id }
  });
  const destination = await prisma.location.create({
    data: { name: "Outbound ledger guard destination", siteId: destinationSite.id }
  });
  const otherItem = await prisma.item.create({
    data: { companyId: fixture.company.id, itemName: "Other outbound ledger item" }
  });
  for (const stock of [
    { companyId: fixture.company.id, itemId: fixture.item.id, locationId: fixture.location.id },
    { companyId: fixture.company.id, itemId: fixture.item.id, locationId: destination.id },
    { companyId: fixture.company.id, itemId: otherItem.id, locationId: fixture.location.id },
    {
      companyId: foreignFixture.company.id,
      itemId: foreignFixture.item.id,
      locationId: foreignFixture.location.id
    }
  ]) {
    await prisma.stockMovement.create({
      data: {
        ...stock,
        movementType: "OPENING_STOCK",
        signedQuantity: "5.000",
        actorRef: "test-auth:ledger-user"
      }
    });
  }

  const transfer = await prisma.stockTransfer.create({
    data: {
      companyId: fixture.company.id,
      sourceLocationId: fixture.location.id,
      destinationLocationId: destination.id,
      createdByRef: "test-auth:transfer-user"
    }
  });
  const line = await prisma.stockTransferLine.create({
    data: {
      companyId: fixture.company.id,
      transferId: transfer.id,
      itemId: fixture.item.id,
      quantity: "1.000"
    }
  });
  const sourceRef = `stock-transfer:${transfer.id}:line:${line.id}:out`;
  const mismatches = ["missing", "type", "quantity", "item", "location", "company", "sourceRef"] as const;

  for (const mismatch of mismatches) {
    await assert.rejects(
      prisma.$transaction(async transaction => {
        await transaction.stockTransfer.update({
          where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } },
          data: {
            status: "DISPATCHED",
            dispatchedAt: new Date(),
            dispatchedByRef: "test-auth:transfer-user"
          }
        });

        if (mismatch === "missing") {
          return;
        }

        await transaction.stockMovement.create({
          data: {
            companyId: fixture.company.id,
            itemId: fixture.item.id,
            locationId: fixture.location.id,
            movementType: "TRANSFER_OUT",
            signedQuantity: "-1.000",
            actorRef: "test-auth:transfer-user",
            sourceRef,
            ...(mismatch === "type"
              ? { movementType: "TRANSFER_IN" as const, signedQuantity: "1.000" }
              : {}),
            ...(mismatch === "quantity" ? { signedQuantity: "-0.500" } : {}),
            ...(mismatch === "item" ? { itemId: otherItem.id } : {}),
            ...(mismatch === "location" ? { locationId: destination.id } : {}),
            ...(mismatch === "company"
              ? {
                  companyId: foreignFixture.company.id,
                  itemId: foreignFixture.item.id,
                  locationId: foreignFixture.location.id
                }
              : {}),
            ...(mismatch === "sourceRef" ? { sourceRef: `${sourceRef}:wrong` } : {})
          }
        });
      }),
      error => error instanceof Error && /ledger movements do not match transfer lines/i.test(error.message)
    );

    const persistedTransfer = await prisma.stockTransfer.findUniqueOrThrow({
      where: { companyId_id: { companyId: fixture.company.id, id: transfer.id } }
    });
    assert.equal(persistedTransfer.status, "DRAFT");
    assert.equal(
      await prisma.stockMovement.count({ where: { companyId: fixture.company.id, sourceRef } }),
      0
    );
  }
});

test("database requires matching inbound movements and rolls back failed receipts", async () => {
  const transfer = await createDispatchedTransferFixture();
  try {
    const receivedAt = new Date();
    await assert.rejects(
      prisma.$transaction(transaction =>
        transaction.stockTransfer.update({
          where: {
            companyId_id: {
              companyId: transfer.fixture.company.id,
              id: transfer.transferId
            }
          },
          data: {
            status: "RECEIVED",
            receivedAt,
            receivedByRef: "test-auth:transfer-user"
          }
        })
      ),
      error => error instanceof Error && /ledger movements do not match transfer lines/i.test(error.message)
    );

    await assert.rejects(
      prisma.$transaction(async transaction => {
        await transaction.stockTransfer.update({
          where: {
            companyId_id: {
              companyId: transfer.fixture.company.id,
              id: transfer.transferId
            }
          },
          data: {
            status: "RECEIVED",
            receivedAt,
            receivedByRef: "test-auth:transfer-user"
          }
        });
        await transaction.stockMovement.create({
          data: {
            companyId: transfer.fixture.company.id,
            itemId: transfer.fixture.item.id,
            locationId: transfer.fixture.location.id,
            movementType: "TRANSFER_IN",
            signedQuantity: "1.000",
            actorRef: "test-auth:transfer-user",
            sourceRef: `stock-transfer:${transfer.transferId}:line:${transfer.lineId}:in`
          }
        });
      }),
      error => error instanceof Error && /ledger movements do not match transfer lines/i.test(error.message)
    );

    const persistedTransfer = await prisma.stockTransfer.findUniqueOrThrow({
      where: {
        companyId_id: {
          companyId: transfer.fixture.company.id,
          id: transfer.transferId
        }
      }
    });
    assert.equal(persistedTransfer.status, "DISPATCHED");
    assert.equal(
      await prisma.stockMovement.count({
        where: {
          companyId: transfer.fixture.company.id,
          sourceRef: `stock-transfer:${transfer.transferId}:line:${transfer.lineId}:in`
        }
      }),
      0
    );
  } finally {
    await close(transfer.server.server);
  }
});
