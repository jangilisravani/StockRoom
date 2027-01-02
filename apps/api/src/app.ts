import express from "express";
import { prisma } from "@stockroom/database";

import { createStockMovementRouter } from "./routes/stockMovements.js";
import purchaseOrdersRouter from "./routes/purchaseOrders.js";
import receivingRouter from "./routes/receiving.js";
import { resolveDevelopmentActor } from "./middleware/actorAuthorization.js";
import { publishStockUpdate } from "./socket.js";
import { createStockTransferRouter } from "./routes/stockTransfers.js";
import { createStockCountRouter } from "./routes/stockCounts.js";

const app = express();

// CORS configuration
const allowedOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "https://stock-room-murex.vercel.app"
];

app.use((request, response, next) => {
  const origin = request.headers.origin;

  if (origin && allowedOrigins.includes(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");

    response.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, x-company-id, x-actor-ref"
    );

    response.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, PUT, DELETE, OPTIONS"
    );
  }

  if (request.method === "OPTIONS") {
    response.sendStatus(204);
    return;
  }

  next();
});

app.use(express.json());

// Health check
app.get("/api/v1/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

// Purchase order and receiving routes
app.use(purchaseOrdersRouter);
app.use(receivingRouter);

// Stock movement routes with live Socket.io updates
app.use(
  createStockMovementRouter({
    resolveAuthorizedActorRef: resolveDevelopmentActor,
    emitStockUpdate: ({ companyId, itemId, locationId }) => {
      publishStockUpdate(companyId, itemId, locationId);
    }
  })
);

// Stock transfer routes with development actor authorization
app.use(
  createStockTransferRouter({
    resolveAuthorizedActorRef: resolveDevelopmentActor
  })
);

// Stock count routes with development actor authorization
app.use(
  createStockCountRouter({
    resolveAuthorizedActorRef: resolveDevelopmentActor,
    emitStockUpdate: ({ companyId, itemId, locationId }) => {
      publishStockUpdate(companyId, itemId, locationId);
    }
  })
);

// Items API authorization
app.use("/api/v1/items", async (request, response, next) => {
  const companyId = request.header("x-company-id");

  if (!companyId) {
    response.status(400).json({
      error: "Company ID is required"
    });
    return;
  }

  try {
    const actorRef = await resolveDevelopmentActor(request, companyId);

    if (!actorRef) {
      response.status(403).json({
        error: "Actor is not authorized for this company"
      });
      return;
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true }
    });

    if (!company) {
      response.status(404).json({
        error: "Company not found"
      });
      return;
    }

    next();
  } catch (error) {
    console.error("Items authorization error:", error);

    response.status(500).json({
      error: "Could not verify authorization"
    });
  }
});

// Search and retrieve items
app.get("/api/v1/items", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;
    const search = String(request.query.search ?? "").trim();

    const items = await prisma.item.findMany({
      where: {
        companyId,
        ...(search
          ? {
              OR: [
                { itemName: { contains: search, mode: "insensitive" } },
                { genericName: { contains: search, mode: "insensitive" } },
                { barcode: { contains: search, mode: "insensitive" } }
              ]
            }
          : {})
      },
      orderBy: { itemName: "asc" }
    });

    response.json(items);
  } catch (error) {
    console.error("Retrieve items error:", error);

    response.status(500).json({
      error: "Could not retrieve items"
    });
  }
});

// Add a new item
app.post("/api/v1/items", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;

    const {
      itemName,
      genericName,
      manufacturer,
      form,
      strength,
      pack,
      hsnCode,
      barcode
    } = request.body;

    if (typeof itemName !== "string" || !itemName.trim()) {
      response.status(400).json({
        error: "Item name is required"
      });
      return;
    }

    const item = await prisma.item.create({
      data: {
        companyId,
        itemName: itemName.trim(),
        genericName: genericName ?? null,
        manufacturer: manufacturer ?? null,
        form: form ?? null,
        strength: strength ?? null,
        pack: pack ?? null,
        hsnCode: hsnCode ?? null,
        barcode: barcode ?? null
      }
    });

    response.status(201).json(item);
  } catch (error) {
    console.error("Create item error:", error);

    response.status(500).json({
      error: "Could not create item. Check for duplicate barcode."
    });
  }
});

// Update an item
app.patch("/api/v1/items/:id", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;

    const {
      itemName,
      genericName,
      manufacturer,
      form,
      strength,
      pack,
      hsnCode,
      barcode
    } = request.body;

    const item = await prisma.item.updateMany({
      where: {
        id: request.params.id,
        companyId
      },
      data: {
        ...(typeof itemName === "string"
          ? { itemName: itemName.trim() }
          : {}),
        ...(typeof genericName === "string" ? { genericName } : {}),
        ...(typeof manufacturer === "string" ? { manufacturer } : {}),
        ...(typeof form === "string" ? { form } : {}),
        ...(typeof strength === "string" ? { strength } : {}),
        ...(typeof pack === "string" ? { pack } : {}),
        ...(typeof hsnCode === "string" ? { hsnCode } : {}),
        ...(typeof barcode === "string" ? { barcode } : {})
      }
    });

    if (item.count === 0) {
      response.status(404).json({
        error: "Item not found"
      });
      return;
    }

    response.json({
      message: "Item updated successfully"
    });
  } catch (error) {
    console.error("Update item error:", error);

    response.status(500).json({
      error: "Could not update item"
    });
  }
});

// Discontinue an item without deleting it
app.patch("/api/v1/items/:id/discontinue", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;

    const result = await prisma.item.updateMany({
      where: {
        id: request.params.id,
        companyId
      },
      data: {
        isActive: false
      }
    });

    if (result.count === 0) {
      response.status(404).json({
        error: "Item not found"
      });
      return;
    }

    response.json({
      message: "Item discontinued successfully"
    });
  } catch (error) {
    console.error("Discontinue item error:", error);

    response.status(500).json({
      error: "Could not discontinue item"
    });
  }
});

export default app;