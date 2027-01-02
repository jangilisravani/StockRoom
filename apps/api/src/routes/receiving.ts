import express from "express";
import {
  prisma,
  StockMovementType
} from "@stockroom/database";

const router = express.Router();

const quantityPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;

// Verify company and actor only for receiving requests
router.use(
  "/api/v1/purchase-orders/:purchaseOrderId/receipts",
  async (request, response, next) => {
    const companyId = request.header("x-company-id");
    const actorRef = request.header("x-actor-ref");

    if (!companyId) {
      response.status(400).json({
        error: "Company ID is required"
      });
      return;
    }

    if (!actorRef?.trim()) {
      response.status(403).json({
        error: "Actor reference is required"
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

// POST /api/v1/purchase-orders/:purchaseOrderId/receipts
router.post(
  "/api/v1/purchase-orders/:purchaseOrderId/receipts",
  async (request, response) => {
    const companyId = request.header("x-company-id")!;
    const actorRef = request.header("x-actor-ref")!.trim();

    const { purchaseOrderId } = request.params;
    const { locationId, items } = request.body;

    if (
      typeof locationId !== "string" ||
      !Array.isArray(items) ||
      items.length === 0
    ) {
      response.status(400).json({
        error: "Location ID and receipt items are required"
      });
      return;
    }

    const seenItemIds = new Set<string>();

    for (const item of items) {
      if (
        typeof item.itemId !== "string" ||
        typeof item.quantity !== "string" ||
        !quantityPattern.test(item.quantity) ||
        Number(item.quantity) <= 0
      ) {
        response.status(400).json({
          error: "Each item needs a valid item ID and positive quantity"
        });
        return;
      }

      if (seenItemIds.has(item.itemId)) {
        response.status(400).json({
          error: "An item cannot appear more than once in one receipt"
        });
        return;
      }

      seenItemIds.add(item.itemId);

      if (
        item.expiryDate !== undefined &&
        (
          typeof item.expiryDate !== "string" ||
          Number.isNaN(Date.parse(item.expiryDate))
        )
      ) {
        response.status(400).json({
          error: "Invalid expiry date"
        });
        return;
      }

      if (
        item.unitCost !== undefined &&
        (
          typeof item.unitCost !== "string" ||
          !quantityPattern.test(item.unitCost)
        )
      ) {
        response.status(400).json({
          error: "Invalid unit cost"
        });
        return;
      }
    }

    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const purchaseOrder = await tx.purchaseOrder.findFirst({
            where: {
              id: purchaseOrderId,
              companyId
            },
            include: {
              items: true
            }
          });

          if (!purchaseOrder) {
            throw new Error("PURCHASE_ORDER_NOT_FOUND");
          }

          if (
            purchaseOrder.status !== "OPEN" &&
            purchaseOrder.status !== "PARTIALLY_RECEIVED"
          ) {
            throw new Error("PURCHASE_ORDER_NOT_OPEN");
          }

          const location = await tx.location.findUnique({
            where: { id: locationId },
            include: {
              site: {
                select: { companyId: true }
              }
            }
          });

          if (
            !location ||
            location.site.companyId !== companyId
          ) {
            throw new Error("INVALID_LOCATION");
          }

          for (const receivedItem of items) {
            const poItem = purchaseOrder.items.find(
              (item) => item.itemId === receivedItem.itemId
            );

            if (!poItem) {
              throw new Error("ITEM_NOT_IN_PURCHASE_ORDER");
            }

            const quantity = Number(receivedItem.quantity);
            const ordered = Number(poItem.orderedQuantity);
            const alreadyReceived = Number(poItem.receivedQuantity);
            const remaining = ordered - alreadyReceived;

            if (quantity > remaining) {
              throw new Error("OVER_RECEIPT");
            }

            await tx.purchaseOrderItem.update({
              where: { id: poItem.id },
              data: {
                receivedQuantity: {
                  increment: receivedItem.quantity
                }
              }
            });

            await tx.stockMovement.create({
              data: {
                companyId,
                itemId: receivedItem.itemId,
                locationId,
                movementType: StockMovementType.RECEIPT,
                signedQuantity: receivedItem.quantity,
                actorRef,
                sourceRef:
                  `PO-${purchaseOrderId}-${Date.now()}-${receivedItem.itemId}`,
                batchNumber: receivedItem.batchNumber ?? null,
                expiryDate: receivedItem.expiryDate
                  ? new Date(receivedItem.expiryDate)
                  : null,
                unitCost: receivedItem.unitCost ?? null
              }
            });
          }

          const updatedItems = await tx.purchaseOrderItem.findMany({
            where: { purchaseOrderId }
          });

          const fullyReceived = updatedItems.every(
            (item) =>
              Number(item.receivedQuantity) >=
              Number(item.orderedQuantity)
          );

          const updatedOrder = await tx.purchaseOrder.update({
            where: { id: purchaseOrderId },
            data: {
              status: fullyReceived
                ? "RECEIVED"
                : "PARTIALLY_RECEIVED"
            },
            include: {
              supplier: true,
              items: {
                include: { item: true }
              }
            }
          });

          return updatedOrder;
        },
        {
          isolationLevel: "Serializable"
        }
      );

      response.status(201).json({
        message: "Stock received successfully",
        purchaseOrder: result
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "";

      const errors: Record<string, { status: number; message: string }> = {
        PURCHASE_ORDER_NOT_FOUND: {
          status: 404,
          message: "Purchase order not found"
        },
        PURCHASE_ORDER_NOT_OPEN: {
          status: 400,
          message: "Purchase order is not open for receiving"
        },
        INVALID_LOCATION: {
          status: 400,
          message: "Invalid location for this company"
        },
        ITEM_NOT_IN_PURCHASE_ORDER: {
          status: 400,
          message: "Item does not belong to this purchase order"
        },
        OVER_RECEIPT: {
          status: 400,
          message: "Received quantity cannot exceed ordered quantity"
        }
      };

      const knownError = errors[message];

      if (knownError) {
        response.status(knownError.status).json({
          error: knownError.message
        });
        return;
      }

      console.error("Receiving error:", error);

      response.status(500).json({
        error: "Could not receive stock"
      });
    }
  }
);

export default router;