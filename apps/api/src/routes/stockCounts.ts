import express, { type Request } from "express";
import {
  prisma,
  StockCountStatus,
  StockMovementType,
  type PrismaClient
} from "@stockroom/database";

import type { StockActorResolver } from "./stockMovements.js";

interface StockCountRouterOptions {
  database?: PrismaClient;
  resolveAuthorizedActorRef?: StockActorResolver;
  emitStockUpdate?: (update: {
    companyId: string;
    itemId: string;
    locationId: string;
  }) => void;
}

class CountRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

const quantityPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function isNonnegativeBalanceError(error: unknown): boolean {
  return error instanceof Error &&
    error.message.includes(
      "Stock movement would make on-hand quantity negative"
    );
}

function mapCountError(
  error: unknown,
  response: express.Response
): void {
  if (error instanceof CountRequestError) {
    response.status(error.statusCode).json({
      error: error.message
    });
    return;
  }

  if (isNonnegativeBalanceError(error)) {
    response.status(409).json({
      error: "Stock adjustment would make on-hand quantity negative"
    });
    return;
  }

  if (
    error instanceof Error &&
    "code" in error &&
    error.code === "P2002"
  ) {
    response.status(409).json({
      error: "Stock count movement already exists"
    });
    return;
  }

  console.error("Stock count error:", error);

  response.status(500).json({
    error: "Could not process stock count"
  });
}

function toQuantity(value: unknown): number {
  return Number(value ?? 0);
}

export function createStockCountRouter(
  options: StockCountRouterOptions = {}
) {
  const database = options.database ?? prisma;
  const router = express.Router();

  const authorizedActors = new WeakMap<Request, string>();

  // Authorization for stock count routes
  router.use(
    "/api/v1/stock-counts",
    async (request, response, next) => {
      const companyId = request.header("x-company-id");

      if (!companyId) {
        response.status(400).json({
          error: "Company ID is required"
        });
        return;
      }

      try {
        const actorRef =
          await options.resolveAuthorizedActorRef?.(
            request,
            companyId
          );

        if (!actorRef) {
          response.status(403).json({
            error: "Actor is not authorized for this company"
          });
          return;
        }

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
        console.error("Stock count authorization error:", error);

        response.status(500).json({
          error: "Could not verify company authorization"
        });
      }
    }
  );

  // Create a stock count session
  router.post(
    "/api/v1/stock-counts",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;
      const actorRef = authorizedActors.get(request);

      try {
        if (!actorRef) {
          throw new CountRequestError(
            "Actor is not authorized",
            403
          );
        }

        if (!isRecord(request.body)) {
          throw new CountRequestError(
            "A JSON object is required",
            400
          );
        }

        const locationId = request.body.locationId;

        if (
          typeof locationId !== "string" ||
          !locationId.trim()
        ) {
          throw new CountRequestError(
            "Location ID is required",
            400
          );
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
          throw new CountRequestError(
            "Location not found for company",
            404
          );
        }

        const items = await database.item.findMany({
          where: {
            companyId,
            isActive: true
          },
          select: {
            id: true
          },
          orderBy: {
            itemName: "asc"
          }
        });

        const balances = await database.stockMovement.groupBy({
          by: ["itemId"],
          where: {
            companyId,
            locationId
          },
          _sum: {
            signedQuantity: true
          }
        });

        const balanceMap = new Map(
          balances.map(balance => [
            balance.itemId,
            toQuantity(balance._sum.signedQuantity)
          ])
        );

        const stockCount = await database.$transaction(
          async transaction => {
            const created = await transaction.stockCount.create({
              data: {
                companyId,
                locationId,
                createdByRef: actorRef
              },
              select: { id: true }
            });

            if (items.length > 0) {
              await transaction.stockCountLine.createMany({
                data: items.map(item => ({
                  companyId,
                  stockCountId: created.id,
                  itemId: item.id,
                  systemQuantity: (
                    balanceMap.get(item.id) ?? 0
                  ).toFixed(3)
                }))
              });
            }

            return transaction.stockCount.findUniqueOrThrow({
              where: {
                companyId_id: {
                  companyId,
                  id: created.id
                }
              },
              include: {
                lines: {
                  include: {
                    item: true
                  }
                }
              }
            });
          }
        );

        response.status(201).json(stockCount);
      } catch (error) {
        mapCountError(error, response);
      }
    }
  );

  // List stock count sessions
  router.get(
    "/api/v1/stock-counts",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;

      try {
        const counts = await database.stockCount.findMany({
          where: { companyId },
          include: {
            location: true,
            lines: {
              select: {
                id: true,
                countedQuantity: true,
                variance: true
              }
            }
          },
          orderBy: {
            createdAt: "desc"
          }
        });

        response.json(counts);
      } catch (error) {
        mapCountError(error, response);
      }
    }
  );

  // Retrieve one stock count
  router.get(
    "/api/v1/stock-counts/:id",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;

      try {
        const stockCount =
          await database.stockCount.findUnique({
            where: {
              companyId_id: {
                companyId,
                id: request.params.id
              }
            },
            include: {
              location: true,
              lines: {
                include: {
                  item: true
                },
                orderBy: {
                  id: "asc"
                }
              }
            }
          });

        if (!stockCount) {
          throw new CountRequestError(
            "Stock count not found",
            404
          );
        }

        response.json(stockCount);
      } catch (error) {
        mapCountError(error, response);
      }
    }
  );

  // Enter physical counted quantity
  router.patch(
    "/api/v1/stock-counts/:id/lines/:lineId",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;

      try {
        if (!isRecord(request.body)) {
          throw new CountRequestError(
            "A JSON object is required",
            400
          );
        }

        const quantity = request.body.countedQuantity;

        if (
          typeof quantity !== "string" ||
          !quantityPattern.test(quantity)
        ) {
          throw new CountRequestError(
            "Counted quantity must be non-negative with at most 3 decimal places",
            400
          );
        }

        const line = await database.stockCountLine.findFirst({
          where: {
            id: request.params.lineId,
            companyId,
            stockCountId: request.params.id
          },
          include: {
            stockCount: {
              select: {
                status: true
              }
            }
          }
        });

        if (!line) {
          throw new CountRequestError(
            "Stock count line not found",
            404
          );
        }

        if (line.stockCount.status !== StockCountStatus.DRAFT) {
          throw new CountRequestError(
            "Completed stock counts cannot be changed",
            409
          );
        }

        const variance = (
          Number(quantity) -
          toQuantity(line.systemQuantity)
        ).toFixed(3);

        const updated = await database.stockCountLine.update({
          where: { id: line.id },
          data: {
            countedQuantity: quantity,
            variance
          },
          include: {
            item: true
          }
        });

        response.json(updated);
      } catch (error) {
        mapCountError(error, response);
      }
    }
  );

  // Complete stock count and post ledger adjustments
  router.post(
    "/api/v1/stock-counts/:id/complete",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;
      const actorRef = authorizedActors.get(request);

      try {
        if (!actorRef) {
          throw new CountRequestError(
            "Actor is not authorized",
            403
          );
        }

        const completed = await database.$transaction(
          async transaction => {
            const count =
              await transaction.stockCount.findUnique({
                where: {
                  companyId_id: {
                    companyId,
                    id: request.params.id
                  }
                },
                include: {
                  lines: true
                }
              });

            if (!count) {
              throw new CountRequestError(
                "Stock count not found",
                404
              );
            }

            if (count.status !== StockCountStatus.DRAFT) {
              throw new CountRequestError(
                "Stock count has already been completed",
                409
              );
            }

            if (
              count.lines.length === 0 ||
              count.lines.some(
                line => line.countedQuantity === null
              )
            ) {
              throw new CountRequestError(
                "Enter counted quantities for all items before completing",
                400
              );
            }

            // Check that system stock has not changed
            // since the stock count session was created.
            for (const line of count.lines) {
              const current = await transaction.stockMovement.aggregate({
                where: {
                  companyId,
                  itemId: line.itemId,
                  locationId: count.locationId
                },
                _sum: {
                  signedQuantity: true
                }
              });

              const currentQuantity = toQuantity(
                current._sum.signedQuantity
              );

              const originalQuantity = toQuantity(
                line.systemQuantity
              );

              if (
                currentQuantity.toFixed(3) !==
                originalQuantity.toFixed(3)
              ) {
                throw new CountRequestError(
                  "Stock changed during counting. Please create a new stock count.",
                  409
                );
              }
            }

            const transition =
              await transaction.stockCount.updateMany({
                where: {
                  id: count.id,
                  companyId,
                  status: StockCountStatus.DRAFT
                },
                data: {
                  status: StockCountStatus.COMPLETED,
                  completedByRef: actorRef,
                  completedAt: new Date()
                }
              });

            if (transition.count !== 1) {
              throw new CountRequestError(
                "Stock count has already been completed",
                409
              );
            }

            for (const line of count.lines) {
              const variance = Number(
                line.countedQuantity
              ) - toQuantity(line.systemQuantity);

              if (Math.abs(variance) < 0.0005) {
                continue;
              }

              await transaction.stockMovement.create({
                data: {
                  companyId,
                  itemId: line.itemId,
                  locationId: count.locationId,
                  movementType: StockMovementType.ADJUSTMENT,
                  signedQuantity: variance.toFixed(3),
                  actorRef,
                  sourceRef:
                    `stock-count:${count.id}:line:${line.id}`
                }
              });
            }

            return transaction.stockCount.findUniqueOrThrow({
              where: {
                companyId_id: {
                  companyId,
                  id: count.id
                }
              },
              include: {
                location: true,
                lines: {
                  include: {
                    item: true
                  }
                }
              }
            });
          }
        );

        // Publish updates only after transaction succeeds.
        for (const line of completed.lines) {
          if (
            line.variance !== null &&
            Math.abs(Number(line.variance)) >= 0.0005
          ) {
            options.emitStockUpdate?.({
              companyId,
              itemId: line.itemId,
              locationId: completed.locationId
            });
          }
        }

        response.json(completed);
      } catch (error) {
        mapCountError(error, response);
      }
    }
  );

  return router;
}