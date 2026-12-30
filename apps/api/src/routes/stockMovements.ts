
import express, { type Request } from "express";
import {
  prisma,
  StockMovementType,
  type PrismaClient
} from "@stockroom/database";

type StockDatabase = Pick<
  PrismaClient,
  "company" | "item" | "location" | "stockMovement"
>;

export type StockActorResolver = (
  request: Request,
  companyId: string
) => string | null | Promise<string | null>;

interface StockMovementRouterOptions {
  database?: StockDatabase;

  // Return an actor only when authenticated and authorized for this company.
  resolveAuthorizedActorRef?: StockActorResolver;

  // Publish an event after a stock movement is successfully saved.
  emitStockUpdate?: (event: {
    companyId: string;
    itemId: string;
    locationId: string;
  }) => void;
}

const quantityPattern = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;
const unitCostPattern = /^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/;

function isMovementType(value: unknown): value is StockMovementType {
  return Object.values(StockMovementType).some(type => type === value);
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export function createStockMovementRouter(
  options: StockMovementRouterOptions = {}
) {
  const database = options.database ?? prisma;
  const router = express.Router();

  const authorizedActors = new WeakMap<Request, string>();

  router.use(async (request, response, next) => {
    const companyId = request.header("x-company-id");

    if (!companyId) {
      response.status(400).json({
        error: "Company ID is required"
      });
      return;
    }

    let actorRef: string | null | undefined;

    try {
      actorRef = await options.resolveAuthorizedActorRef?.(
        request,
        companyId
      );
    } catch (error) {
      console.error(
        "Could not authorize stock movement company access",
        error
      );

      response.status(500).json({
        error: "Could not authorize company access"
      });

      return;
    }

    if (typeof actorRef !== "string" || !actorRef.trim()) {
      response.status(403).json({
        error: "Actor is not authorized for this company"
      });

      return;
    }

    authorizedActors.set(request, actorRef.trim());

    try {
      const company = await database.company.findUnique({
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
      console.error(
        "Could not verify stock movement company",
        error
      );

      response.status(500).json({
        error: "Could not verify company"
      });
    }
  });

  // Create stock movement
  router.post("/api/v1/stock-movements", async (request, response) => {
    const companyId = request.header("x-company-id")!;
    const actorRef = authorizedActors.get(request);

    if (!actorRef) {
      response.status(403).json({
        error: "Actor is not authorized for this company"
      });

      return;
    }

    const body: unknown = request.body;

    if (
      body === null ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      response.status(400).json({
        error: "A JSON object is required"
      });

      return;
    }

    const {
      itemId,
      locationId,
      movementType,
      signedQuantity,
      batchNumber,
      expiryDate,
      unitCost,
      sourceRef
    } = body as Record<string, unknown>;

    if (typeof itemId !== "string" || !itemId.trim()) {
      response.status(400).json({
        error: "Item ID is required"
      });

      return;
    }

    if (typeof locationId !== "string" || !locationId.trim()) {
      response.status(400).json({
        error: "Location ID is required"
      });

      return;
    }

    if (!isMovementType(movementType)) {
      response.status(400).json({
        error: "Valid movement type is required"
      });

      return;
    }

    if (
      typeof signedQuantity !== "string" ||
      !quantityPattern.test(signedQuantity) ||
      Number(signedQuantity) === 0
    ) {
      response.status(400).json({
        error:
          "Signed quantity must be a non-zero decimal string with at most 3 decimal places"
      });

      return;
    }

    const isNegative = signedQuantity.startsWith("-");

    const requiresPositive =
      movementType === StockMovementType.OPENING_STOCK ||
      movementType === StockMovementType.RECEIPT ||
      movementType === StockMovementType.TRANSFER_IN;

    const requiresNegative =
      movementType === StockMovementType.ISSUE ||
      movementType === StockMovementType.TRANSFER_OUT;

    if (
      (requiresPositive && isNegative) ||
      (requiresNegative && !isNegative)
    ) {
      response.status(400).json({
        error: "Signed quantity does not match the movement type"
      });

      return;
    }

    if (
      batchNumber !== undefined &&
      batchNumber !== null &&
      typeof batchNumber !== "string"
    ) {
      response.status(400).json({
        error: "Batch number must be a string"
      });

      return;
    }

    if (
      expiryDate !== undefined &&
      expiryDate !== null &&
      (
        typeof expiryDate !== "string" ||
        !isIsoDate(expiryDate)
      )
    ) {
      response.status(400).json({
        error: "Expiry date must use YYYY-MM-DD"
      });

      return;
    }

    if (
      unitCost !== undefined &&
      unitCost !== null &&
      (
        typeof unitCost !== "string" ||
        !unitCostPattern.test(unitCost)
      )
    ) {
      response.status(400).json({
        error:
          "Unit cost must be a non-negative decimal string with at most 4 decimal places"
      });

      return;
    }

    if (
      sourceRef !== undefined &&
      sourceRef !== null &&
      (
        typeof sourceRef !== "string" ||
        !sourceRef.trim() ||
        sourceRef.length > 500
      )
    ) {
      response.status(400).json({
        error: "Source reference must be 1 to 500 characters"
      });

      return;
    }

    if (typeof sourceRef === "string" && sourceRef.trim().startsWith("stock-transfer:")) {
      response.status(400).json({ error: "Source reference prefix is reserved for stock transfers" });
      return;
    }

    try {
      const item = await database.item.findUnique({
        where: {
          companyId_id: {
            companyId,
            id: itemId
          }
        },
        select: { id: true }
      });

      if (!item) {
        response.status(404).json({
          error: "Item not found for company"
        });

        return;
      }

      const location = await database.location.findFirst({
        where: {
          id: locationId,
          site: {
            is: { companyId }
          }
        },
        select: { id: true }
      });

      if (!location) {
        response.status(404).json({
          error: "Location not found for company"
        });

        return;
      }

      // Save stock movement in the database.
      const movement = await database.stockMovement.create({
        data: {
          companyId,
          itemId,
          locationId,
          movementType,
          signedQuantity,
          actorRef,

          ...(typeof batchNumber === "string" && batchNumber.trim()
            ? { batchNumber: batchNumber.trim() }
            : {}),

          ...(typeof expiryDate === "string"
            ? {
                expiryDate: new Date(
                  `${expiryDate}T00:00:00.000Z`
                )
              }
            : {}),

          ...(typeof unitCost === "string"
            ? { unitCost }
            : {}),

          ...(typeof sourceRef === "string"
            ? { sourceRef: sourceRef.trim() }
            : {})
        }
      });

      // Notify connected clients only after successful database creation.
      try {
        options.emitStockUpdate?.({
          companyId,
          itemId,
          locationId
        });
      } catch (socketError) {
        console.error(
          "Could not publish stock update event",
          socketError
        );
      }

      response.status(201).json(movement);

    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes(
          "Stock movement would make on-hand quantity negative"
        )
      ) {
        response.status(409).json({
          error: "Movement would make stock on hand negative"
        });

        return;
      }

      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "P2002"
      ) {
        response.status(409).json({
          error: "Source reference already exists"
        });

        return;
      }

      console.error("Could not create stock movement", error);

      response.status(500).json({
        error: "Could not create stock movement"
      });
    }
  });

  // Retrieve stock movements
  router.get("/api/v1/stock-movements", async (request, response) => {
    const companyId = request.header("x-company-id")!;

    const {
      itemId,
      locationId,
      cursor,
      limit: limitParam
    } = request.query;

    if (
      (itemId !== undefined && typeof itemId !== "string") ||
      (locationId !== undefined && typeof locationId !== "string") ||
      (cursor !== undefined && typeof cursor !== "string") ||
      (limitParam !== undefined && typeof limitParam !== "string")
    ) {
      response.status(400).json({
        error: "Query parameters must be single values"
      });

      return;
    }

    const limit =
      limitParam === undefined ? 50 : Number(limitParam);

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      response.status(400).json({
        error: "Limit must be an integer from 1 to 100"
      });

      return;
    }

    try {
      if (typeof itemId === "string") {
        const item = await database.item.findUnique({
          where: {
            companyId_id: {
              companyId,
              id: itemId
            }
          },
          select: { id: true }
        });

        if (!item) {
          response.status(404).json({
            error: "Item not found for company"
          });

          return;
        }
      }

      if (typeof locationId === "string") {
        const location = await database.location.findFirst({
          where: {
            id: locationId,
            site: { is: { companyId } }
          },
          select: { id: true }
        });

        if (!location) {
          response.status(404).json({
            error: "Location not found for company"
          });

          return;
        }
      }

      if (typeof cursor === "string") {
        const cursorMovement =
          await database.stockMovement.findFirst({
            where: {
              id: cursor,
              companyId,
              ...(typeof itemId === "string" ? { itemId } : {}),
              ...(typeof locationId === "string"
                ? { locationId }
                : {})
            },
            select: { id: true }
          });

        if (!cursorMovement) {
          response.status(400).json({
            error: "Cursor is not valid for this query"
          });

          return;
        }
      }

      const movements = await database.stockMovement.findMany({
        where: {
          companyId,
          ...(typeof itemId === "string" ? { itemId } : {}),
          ...(typeof locationId === "string"
            ? { locationId }
            : {})
        },
        orderBy: [
          { createdAt: "desc" },
          { id: "desc" }
        ],
        ...(typeof cursor === "string"
          ? {
              cursor: { id: cursor },
              skip: 1
            }
          : {}),
        take: limit + 1
      });

      const hasMore = movements.length > limit;

      const items = hasMore
        ? movements.slice(0, limit)
        : movements;

      response.json({
        items,
        nextCursor: hasMore
          ? items[items.length - 1]?.id ?? null
          : null
      });

    } catch (error) {
      console.error(
        "Could not retrieve stock movements",
        error
      );

      response.status(500).json({
        error: "Could not retrieve stock movements"
      });
    }
  });

  // Calculate stock on hand
  router.get("/api/v1/stock-on-hand", async (request, response) => {
    const companyId = request.header("x-company-id")!;

    const { itemId, locationId } = request.query;

    if (
      typeof itemId !== "string" ||
      !itemId.trim() ||
      (
        locationId !== undefined &&
        typeof locationId !== "string"
      )
    ) {
      response.status(400).json({
        error:
          "Item ID and a single optional location ID are required"
      });

      return;
    }

    try {
      const item = await database.item.findUnique({
        where: {
          companyId_id: {
            companyId,
            id: itemId
          }
        },
        select: { id: true }
      });

      if (!item) {
        response.status(404).json({
          error: "Item not found for company"
        });

        return;
      }

      if (typeof locationId === "string") {
        const location = await database.location.findFirst({
          where: {
            id: locationId,
            site: { is: { companyId } }
          },
          select: { id: true }
        });

        if (!location) {
          response.status(404).json({
            error: "Location not found for company"
          });

          return;
        }
      }

      const total = await database.stockMovement.aggregate({
        where: {
          companyId,
          itemId,
          ...(typeof locationId === "string"
            ? { locationId }
            : {})
        },
        _sum: {
          signedQuantity: true
        }
      });

      response.json({
        itemId,
        ...(typeof locationId === "string"
          ? { locationId }
          : {}),
        onHand:
          total._sum.signedQuantity?.toFixed(3) ?? "0.000"
      });

    } catch (error) {
      console.error(
        "Could not calculate stock on hand",
        error
      );

      response.status(500).json({
        error: "Could not calculate stock on hand"
      });
    }
  });

  return router;
}
