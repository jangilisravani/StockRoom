import express, { type Request } from "express";
import {
  prisma,
  StockMovementType,
  StockTransferStatus,
  type PrismaClient
} from "@stockroom/database";
import type { StockActorResolver } from "./stockMovements.js";

interface StockTransferRouterOptions {
  database?: PrismaClient;
  resolveAuthorizedActorRef?: StockActorResolver;
}

interface TransferLineInput {
  itemId: string;
  quantity: string;
  batchNumber?: string | null;
  expiryDate?: string | null;
  unitCost?: string | null;
}

class TransferRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

const quantityPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;
const unitCostPattern = /^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/;

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateTransferLines(value: unknown): TransferLineInput[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new TransferRequestError("Transfer must contain 1 to 100 lines", 400);
  }

  const validatedLines = value.map((line, index) => {
    if (!isRecord(line)) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} must be an object`,
        400
      );
    }

    const { itemId, quantity, batchNumber, expiryDate, unitCost } = line;

    if (typeof itemId !== "string" || !itemId.trim()) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} requires an item ID`,
        400
      );
    }

    if (
      typeof quantity !== "string" ||
      !quantityPattern.test(quantity) ||
      Number(quantity) <= 0
    ) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} quantity must be positive with at most 3 decimal places`,
        400
      );
    }

    if (
      batchNumber !== undefined &&
      batchNumber !== null &&
      typeof batchNumber !== "string"
    ) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} batch number must be a string`,
        400
      );
    }

    if (
      expiryDate !== undefined &&
      expiryDate !== null &&
      (typeof expiryDate !== "string" || !isIsoDate(expiryDate))
    ) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} expiry date must use YYYY-MM-DD`,
        400
      );
    }

    if (
      unitCost !== undefined &&
      unitCost !== null &&
      (typeof unitCost !== "string" || !unitCostPattern.test(unitCost))
    ) {
      throw new TransferRequestError(
        `Transfer line ${index + 1} unit cost must be non-negative with at most 4 decimal places`,
        400
      );
    }

    return {
      itemId: itemId.trim(),
      quantity,
      ...(typeof batchNumber === "string" && batchNumber.trim()
        ? { batchNumber: batchNumber.trim() }
        : {}),
      ...(typeof expiryDate === "string" ? { expiryDate } : {}),
      ...(typeof unitCost === "string" ? { unitCost } : {})
    };
  });

  // Prevent duplicate item entries in a single transfer.
  const uniqueItems = new Set(validatedLines.map(line => line.itemId));

  if (uniqueItems.size !== validatedLines.length) {
    throw new TransferRequestError(
      "Duplicate items are not allowed in a stock transfer",
      400
    );
  }

  return validatedLines;
}

function isNonnegativeBalanceError(error: unknown): boolean {
  return error instanceof Error &&
    error.message.includes(
      "Stock movement would make on-hand quantity negative"
    );
}

function mapTransferError(
  error: unknown,
  response: express.Response
): void {
  if (error instanceof TransferRequestError) {
    response.status(error.statusCode).json({ error: error.message });
    return;
  }

  if (isNonnegativeBalanceError(error)) {
    response.status(409).json({
      error: "Transfer would make source stock negative"
    });
    return;
  }

  if (
    error instanceof Error &&
    "code" in error &&
    error.code === "P2002"
  ) {
    response.status(409).json({
      error: "Transfer movement reference already exists"
    });
    return;
  }

  console.error("Could not process stock transfer", error);

  response.status(500).json({
    error: "Could not process stock transfer"
  });
}

function createTransferMovementSourceRef(
  transferId: string,
  lineId: string,
  direction: "out" | "in"
): string {
  return `stock-transfer:${transferId}:line:${lineId}:${direction}`;
}

export function createStockTransferRouter(
  options: StockTransferRouterOptions = {}
) {
  const database = options.database ?? prisma;
  const router = express.Router();
  const authorizedActors = new WeakMap<Request, string>();

  // Authorization applies ONLY to stock transfer requests.
  router.use(
    "/api/v1/stock-transfers",
    async (request, response, next) => {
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
          "Could not authorize stock transfer company access",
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

        authorizedActors.set(request, actorRef.trim());
        next();
      } catch (error) {
        console.error(
          "Could not verify stock transfer company",
          error
        );

        response.status(500).json({
          error: "Could not verify company"
        });
      }
    }
  );

  // Create stock transfer
  router.post("/api/v1/stock-transfers", async (request, response) => {
    const companyId = request.header("x-company-id")!;
    const actorRef = authorizedActors.get(request);

    if (!actorRef) {
      response.status(403).json({
        error: "Actor is not authorized for this company"
      });
      return;
    }

    try {
      if (!isRecord(request.body)) {
        throw new TransferRequestError("A JSON object is required", 400);
      }

      const { sourceLocationId, destinationLocationId } = request.body;

      if (
        typeof sourceLocationId !== "string" ||
        !sourceLocationId.trim()
      ) {
        throw new TransferRequestError(
          "Source location ID is required",
          400
        );
      }

      if (
        typeof destinationLocationId !== "string" ||
        !destinationLocationId.trim()
      ) {
        throw new TransferRequestError(
          "Destination location ID is required",
          400
        );
      }

      const normalizedSourceLocationId = sourceLocationId.trim();
      const normalizedDestinationLocationId = destinationLocationId.trim();

      if (
        normalizedSourceLocationId === normalizedDestinationLocationId
      ) {
        throw new TransferRequestError(
          "Source and destination locations must differ",
          400
        );
      }

      const lines = validateTransferLines(request.body.lines);

      const locationIds = [
        normalizedSourceLocationId,
        normalizedDestinationLocationId
      ];

      const locations = await database.location.findMany({
        where: {
          id: { in: locationIds },
          site: { is: { companyId } }
        },
        select: { id: true }
      });

      if (locations.length !== 2) {
        throw new TransferRequestError(
          "Source or destination location not found for company",
          404
        );
      }

      const itemIds = [...new Set(lines.map(line => line.itemId))];

      const items = await database.item.findMany({
        where: { companyId, id: { in: itemIds } },
        select: { id: true }
      });

      if (items.length !== itemIds.length) {
        throw new TransferRequestError(
          "One or more items were not found for company",
          404
        );
      }

      const transfer = await database.$transaction(async transaction => {
        const created = await transaction.stockTransfer.create({
          data: {
            companyId,
            sourceLocationId: normalizedSourceLocationId,
            destinationLocationId: normalizedDestinationLocationId,
            createdByRef: actorRef
          },
          select: { id: true }
        });

        await transaction.stockTransferLine.createMany({
          data: lines.map(line => ({
            companyId,
            transferId: created.id,
            itemId: line.itemId,
            quantity: line.quantity,
            ...(line.batchNumber
              ? { batchNumber: line.batchNumber }
              : {}),
            ...(line.expiryDate
              ? {
                  expiryDate: new Date(
                    `${line.expiryDate}T00:00:00.000Z`
                  )
                }
              : {}),
            ...(line.unitCost ? { unitCost: line.unitCost } : {})
          }))
        });

        return transaction.stockTransfer.findUniqueOrThrow({
          where: {
            companyId_id: { companyId, id: created.id }
          },
          include: { lines: true }
        });
      });

      response.status(201).json(transfer);
    } catch (error) {
      mapTransferError(error, response);
    }
  });

  // Dispatch stock transfer
  router.post(
    "/api/v1/stock-transfers/:id/dispatch",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;
      const actorRef = authorizedActors.get(request);

      if (!actorRef) {
        response.status(403).json({
          error: "Actor is not authorized for this company"
        });
        return;
      }

      try {
        const transfer = await database.$transaction(async transaction => {
          const existing = await transaction.stockTransfer.findUnique({
            where: {
              companyId_id: {
                companyId,
                id: request.params.id
              }
            },
            select: { id: true, status: true }
          });

          if (!existing) {
            throw new TransferRequestError("Transfer not found", 404);
          }

          if (existing.status !== StockTransferStatus.DRAFT) {
            throw new TransferRequestError(
              "Only a draft transfer can be dispatched",
              409
            );
          }

          const transition = await transaction.stockTransfer.updateMany({
            where: {
              id: existing.id,
              companyId,
              status: StockTransferStatus.DRAFT
            },
            data: {
              status: StockTransferStatus.DISPATCHED,
              dispatchedAt: new Date(),
              dispatchedByRef: actorRef
            }
          });

          if (transition.count !== 1) {
            throw new TransferRequestError(
              "Transfer has already been dispatched",
              409
            );
          }

          const lines = await transaction.stockTransferLine.findMany({
            where: {
              companyId,
              transferId: existing.id
            },
            orderBy: { id: "asc" }
          });

          const transferDetails =
            await transaction.stockTransfer.findUniqueOrThrow({
              where: {
                companyId_id: {
                  companyId,
                  id: existing.id
                }
              },
              select: { sourceLocationId: true }
            });

          for (const line of lines) {
            await transaction.stockMovement.create({
              data: {
                companyId,
                itemId: line.itemId,
                locationId: transferDetails.sourceLocationId,
                movementType: StockMovementType.TRANSFER_OUT,
                signedQuantity: line.quantity.negated(),
                actorRef,
                batchNumber: line.batchNumber,
                expiryDate: line.expiryDate,
                unitCost: line.unitCost,
                sourceRef: createTransferMovementSourceRef(
                  existing.id,
                  line.id,
                  "out"
                )
              }
            });
          }

          return transaction.stockTransfer.findUniqueOrThrow({
            where: {
              companyId_id: {
                companyId,
                id: existing.id
              }
            },
            include: { lines: true }
          });
        });

        response.json(transfer);
      } catch (error) {
        mapTransferError(error, response);
      }
    }
  );

  // Receive stock transfer
  router.post(
    "/api/v1/stock-transfers/:id/receive",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;
      const actorRef = authorizedActors.get(request);

      if (!actorRef) {
        response.status(403).json({
          error: "Actor is not authorized for this company"
        });
        return;
      }

      try {
        const transfer = await database.$transaction(async transaction => {
          const existing = await transaction.stockTransfer.findUnique({
            where: {
              companyId_id: {
                companyId,
                id: request.params.id
              }
            },
            select: { id: true, status: true }
          });

          if (!existing) {
            throw new TransferRequestError("Transfer not found", 404);
          }

          if (existing.status !== StockTransferStatus.DISPATCHED) {
            throw new TransferRequestError(
              "Only a dispatched transfer can be received",
              409
            );
          }

          const transition = await transaction.stockTransfer.updateMany({
            where: {
              id: existing.id,
              companyId,
              status: StockTransferStatus.DISPATCHED
            },
            data: {
              status: StockTransferStatus.RECEIVED,
              receivedAt: new Date(),
              receivedByRef: actorRef
            }
          });

          if (transition.count !== 1) {
            throw new TransferRequestError(
              "Transfer has already been received",
              409
            );
          }

          const transferDetails =
            await transaction.stockTransfer.findUniqueOrThrow({
              where: {
                companyId_id: {
                  companyId,
                  id: existing.id
                }
              },
              select: { destinationLocationId: true }
            });

          const lines = await transaction.stockTransferLine.findMany({
            where: {
              companyId,
              transferId: existing.id
            },
            orderBy: { id: "asc" }
          });

          for (const line of lines) {
            await transaction.stockMovement.create({
              data: {
                companyId,
                itemId: line.itemId,
                locationId: transferDetails.destinationLocationId,
                movementType: StockMovementType.TRANSFER_IN,
                signedQuantity: line.quantity,
                actorRef,
                batchNumber: line.batchNumber,
                expiryDate: line.expiryDate,
                unitCost: line.unitCost,
                sourceRef: createTransferMovementSourceRef(
                  existing.id,
                  line.id,
                  "in"
                )
              }
            });
          }

          return transaction.stockTransfer.findUniqueOrThrow({
            where: {
              companyId_id: {
                companyId,
                id: existing.id
              }
            },
            include: { lines: true }
          });
        });

        response.json(transfer);
      } catch (error) {
        mapTransferError(error, response);
      }
    }
  );

  // Retrieve in-transit stock
  router.get(
    "/api/v1/stock-transfers/in-transit",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;

      const { cursor, limit: limitParam, itemId } = request.query;

      if (
        (cursor !== undefined && typeof cursor !== "string") ||
        (limitParam !== undefined && typeof limitParam !== "string") ||
        (itemId !== undefined && typeof itemId !== "string")
      ) {
        response.status(400).json({
          error: "Query parameters must be single values"
        });
        return;
      }

      const limit = limitParam === undefined ? 50 : Number(limitParam);

      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        response.status(400).json({
          error: "Limit must be an integer from 1 to 100"
        });
        return;
      }

      try {
        if (typeof itemId === "string") {
          const item = await database.item.findUnique({
            where: {
              companyId_id: { companyId, id: itemId }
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

        if (typeof cursor === "string") {
          const cursorLine =
            await database.stockTransferLine.findFirst({
              where: {
                id: cursor,
                companyId,
                ...(typeof itemId === "string" ? { itemId } : {}),
                transfer: {
                  is: { status: StockTransferStatus.DISPATCHED }
                }
              },
              select: { id: true }
            });

          if (!cursorLine) {
            response.status(400).json({
              error: "Cursor is not valid for this query"
            });
            return;
          }
        }

        const found = await database.stockTransferLine.findMany({
          where: {
            companyId,
            ...(typeof itemId === "string" ? { itemId } : {}),
            transfer: {
              is: {
                companyId,
                status: StockTransferStatus.DISPATCHED
              }
            }
          },
          select: {
            id: true,
            itemId: true,
            quantity: true,
            batchNumber: true,
            expiryDate: true,
            unitCost: true,
            transfer: {
              select: {
                id: true,
                sourceLocationId: true,
                destinationLocationId: true,
                dispatchedAt: true
              }
            }
          },
          orderBy: { id: "asc" },
          ...(typeof cursor === "string"
            ? { cursor: { id: cursor }, skip: 1 }
            : {}),
          take: limit + 1
        });

        const hasMore = found.length > limit;
        const items = hasMore ? found.slice(0, limit) : found;

        response.json({
          items,
          nextCursor: hasMore
            ? items[items.length - 1]?.id ?? null
            : null
        });
      } catch (error) {
        mapTransferError(error, response);
      }
    }
  );

  return router;
}