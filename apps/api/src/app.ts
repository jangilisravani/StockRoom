
import express from "express";
import { prisma } from "@stockroom/database";
import { createStockMovementRouter } from "./routes/stockMovements.js";
import clientImportRoutes from "./routes/client-import.routes.js";
const app = express();

app.use(express.json());
app.use("/api/v1/imports", clientImportRoutes);

app.get("/api/v1/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.use(createStockMovementRouter());

// Require a company ID and ensure the company exists
app.use("/api/v1/items", async (request, response, next) => {
  const companyId = request.header("x-company-id");

  if (!companyId) {
    response.status(400).json({ error: "Company ID is required" });
    return;
  }

  try {
    await prisma.company.upsert({
      where: { id: companyId },
      update: {},
      create: {
        id: companyId,
        name: "Demo Company"
      }
    });

    next();
  } catch {
    response.status(500).json({ error: "Could not verify company" });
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
  } catch {
    response.status(500).json({ error: "Could not retrieve items" });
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
      response.status(400).json({ error: "Item name is required" });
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
  } catch {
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
        ...(typeof itemName === "string" ? { itemName: itemName.trim() } : {}),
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
      response.status(404).json({ error: "Item not found" });
      return;
    }

    response.json({ message: "Item updated successfully" });
  } catch {
    response.status(500).json({ error: "Could not update item" });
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
      data: { isActive: false }
    });

    if (result.count === 0) {
      response.status(404).json({ error: "Item not found" });
      return;
    }

    response.json({ message: "Item discontinued successfully" });
  } catch {
    response.status(500).json({
      error: "Could not discontinue item"
    });
  }
});

export default app;
