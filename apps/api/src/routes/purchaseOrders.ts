import express from "express";
import { prisma } from "@stockroom/database";

const router = express.Router();

const quantityPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;

// Check company ID only for supplier and purchase-order routes
router.use(
  ["/api/v1/suppliers", "/api/v1/purchase-orders"],
  async (request, response, next) => {
    const companyId = request.header("x-company-id");

    if (!companyId) {
      response.status(400).json({
        error: "Company ID is required"
      });
      return;
    }

    try {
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
      console.error("Company verification failed:", error);

      response.status(500).json({
        error: "Could not verify company"
      });
    }
  }
);

// Create a supplier
router.post("/api/v1/suppliers", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;
    const { name, email, phone, address } = request.body;

    if (typeof name !== "string" || !name.trim()) {
      response.status(400).json({
        error: "Supplier name is required"
      });
      return;
    }

    const supplier = await prisma.supplier.create({
      data: {
        companyId,
        name: name.trim(),
        email: email ?? null,
        phone: phone ?? null,
        address: address ?? null
      }
    });

    response.status(201).json(supplier);
  } catch (error) {
    console.error("Could not create supplier:", error);

    response.status(500).json({
      error: "Could not create supplier",
      details: error instanceof Error ? error.message : String(error)
    });
  }
});

// Create a purchase order
router.post("/api/v1/purchase-orders", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;
    const { supplierId, orderNumber, items } = request.body;

    if (typeof supplierId !== "string" || !supplierId.trim()) {
      response.status(400).json({
        error: "Supplier ID is required"
      });
      return;
    }

    if (typeof orderNumber !== "string" || !orderNumber.trim()) {
      response.status(400).json({
        error: "Order number is required"
      });
      return;
    }

    if (!Array.isArray(items) || items.length === 0) {
      response.status(400).json({
        error: "At least one item is required"
      });
      return;
    }

    const supplier = await prisma.supplier.findFirst({
      where: {
        id: supplierId,
        companyId
      }
    });

    if (!supplier) {
      response.status(404).json({
        error: "Supplier not found"
      });
      return;
    }

    for (const item of items) {
      if (
        typeof item.itemId !== "string" ||
        typeof item.orderedQuantity !== "string" ||
        !quantityPattern.test(item.orderedQuantity) ||
        Number(item.orderedQuantity) <= 0
      ) {
        response.status(400).json({
          error: "Each item needs a valid item ID and positive ordered quantity"
        });
        return;
      }

      const existingItem = await prisma.item.findUnique({
        where: {
          companyId_id: {
            companyId,
            id: item.itemId
          }
        }
      });

      if (!existingItem) {
        response.status(404).json({
          error: `Item not found: ${item.itemId}`
        });
        return;
      }
    }

    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        companyId,
        supplierId,
        orderNumber: orderNumber.trim(),
        items: {
          create: items.map((item: {
            itemId: string;
            orderedQuantity: string;
          }) => ({
            itemId: item.itemId,
            orderedQuantity: item.orderedQuantity
          }))
        }
      },
      include: {
        supplier: true,
        items: {
          include: {
            item: true
          }
        }
      }
    });

    response.status(201).json(purchaseOrder);
  } catch (error) {
    console.error("Could not create purchase order:", error);

    response.status(500).json({
      error: "Could not create purchase order",
      details: error instanceof Error ? error.message : String(error)
    });
  }
});

// Get purchase orders
router.get("/api/v1/purchase-orders", async (request, response) => {
  try {
    const companyId = request.header("x-company-id")!;

    const purchaseOrders = await prisma.purchaseOrder.findMany({
      where: { companyId },
      include: {
        supplier: true,
        items: {
          include: {
            item: true
          }
        }
      },
      orderBy: {
        createdAt: "desc"
      }
    });

    response.json(purchaseOrders);
  } catch (error) {
    console.error("Could not retrieve purchase orders:", error);

    response.status(500).json({
      error: "Could not retrieve purchase orders",
      details: error instanceof Error ? error.message : String(error)
    });
  }
});

export default router;