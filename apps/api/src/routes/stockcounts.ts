
import express, { type Request } from "express";
import {
  prisma,
  StockCountStatus,
  StockMovementType,
  type PrismaClient
} from "@stockroom/database";

type StockCountDatabase = Pick<
  PrismaClient,
  | "company"
  | "item"
  | "location"
  | "stockCount"
  | "stockMovement"
  | "$transaction"
>;

type StockActorResolver = (
  request: Request,
  companyId: string
) => string | null | Promise<string | null>;

interface StockCountRouterOptions {
  database?: StockCountDatabase;
  resolveAuthorizedActorRef?: StockActorResolver;
}

const quantityPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,3})?$/;

function toMilli(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 1000n + BigInt((fraction + "000").slice(0, 3));
}

function formatMilli(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 1000n;
  const fraction = (absolute % 1000n).toString().padStart(3, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function createStockCountRouter(
  options: StockCountRouterOptions = {}
) {
  const database = options.database ?? prisma;
  const router = express.Router();
  const authorizedActors = new WeakMap<Request, string>();

  // Authorize company access
  router.use(async (request, response, next) => {
    const companyId = request.header("x-company-id");

    if (!companyId) {
      response.status(400).json({ error: "Company ID is required" });
      return;
    }

    let actorRef: string | null | undefined;

    try {
      actorRef = await options.resolveAuthorizedActorRef?.(
        request,
        companyId
      );
    } catch (error) {
      console.error("Stock count authorization failed", error);
      response.status(500).json({ error: "Could not authorize company access" });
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
        response.status(404).json({ error: "Company not found" });
        return;
      }

      next();
    } catch (error) {
      console.error("Could not verify company", error);
      response.status(500).json({ error: "Could not verify company" });
    }
  });

  // 1. Record a physical stock count
  router.post("/api/v1/stock-counts", async (request, response) => {
    const companyId = request.header("x-company-id")!;
    const body: unknown = request.body;

    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      response.status(400).json({ error: "A JSON object is required" });
      return;
    }

    const { itemId, locationId, countedQuantity } =
      body as Record<string, unknown>;

    if (typeof itemId !== "string" || !itemId.trim()) {
      response.status(400).json({ error: "Item ID is required" });
      return;
    }

    if (typeof locationId !== "string" || !locationId.trim()) {
      response.status(400).json({ error: "Location ID is required" });
      return;
    }

    if (
      typeof countedQuantity !== "string" ||
      !quantityPattern.test(countedQuantity)
    ) {
      response.status(400).json({
        error: "Counted quantity must be a non-negative decimal string with at most 3 decimal places"
      });
      return;
    }

    try {
      const item = await database.item.findUnique({
        where: { companyId_id: { companyId, id: itemId } },
        select: { id: true }
      });

      if (!item) {
        response.status(404).json({ error: "Item not found for company" });
        return;
      }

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

      const stock = await database.stockMovement.aggregate({
        where: { companyId, itemId, locationId },
        _sum: { signedQuantity: true }
      });

      const systemQuantity =
        stock._sum.signedQuantity?.toFixed(3) ?? "0.000";

      const difference =
        toMilli(countedQuantity) - toMilli(systemQuantity);

      const status =
        difference === 0n
          ? StockCountStatus.NO_DIFFERENCE
          : StockCountStatus.PENDING_APPROVAL;

      const count = await database.stockCount.create({
        data: {
          itemId,
          locationId,
          systemQuantity,
          countedQuantity,
          status
        }
      });

      response.status(201).json({
        ...count,
        difference: formatMilli(difference)
      });
    } catch (error) {
      console.error("Could not record stock count", error);
      response.status(500).json({
        error: "Could not record stock count"
      });
    }
  });

  // 2. Retrieve stock count history
  router.get("/api/v1/stock-counts", async (request, response) => {
    const companyId = request.header("x-company-id")!;
    const { itemId, locationId, status } = request.query;

    if (
      (itemId !== undefined && typeof itemId !== "string") ||
      (locationId !== undefined && typeof locationId !== "string") ||
      (status !== undefined && typeof status !== "string")
    ) {
      response.status(400).json({
        error: "Query parameters must be single values"
      });
      return;
    }

    if (
      typeof status === "string" &&
      !Object.values(StockCountStatus).includes(
        status as StockCountStatus
      )
    ) {
      response.status(400).json({ error: "Invalid stock count status" });
      return;
    }

    try {
      const counts = await database.stockCount.findMany({
        where: {
          item: { is: { companyId } },
          location: {
            is: { site: { is: { companyId } } }
          },
          ...(typeof itemId === "string" ? { itemId } : {}),
          ...(typeof locationId === "string" ? { locationId } : {}),
          ...(typeof status === "string"
            ? { status: status as StockCountStatus }
            : {})
        },
        orderBy: { createdAt: "desc" }
      });

      response.json({ items: counts });
    } catch (error) {
      console.error("Could not retrieve stock counts", error);
      response.status(500).json({
        error: "Could not retrieve stock counts"
      });
    }
  });

  // 3. Approve a stock count and create its adjustment
  router.post(
    "/api/v1/stock-counts/:id/approve",
    async (request, response) => {
      const companyId = request.header("x-company-id")!;
      const actorRef = authorizedActors.get(request);
      const countId = request.params.id;

      if (!actorRef) {
        response.status(403).json({
          error: "Actor is not authorized for this company"
        });
        return;
      }

      if (!countId) {
        response.status(400).json({ error: "Stock count ID is required" });
        return;
      }

      try {
        const result = await database.$transaction(async (tx) => {
  const count = await tx.stockCount.findFirst({
    where: {
      id: countId,
      item: { is: { companyId } },
      location: {
        is: { site: { is: { companyId } } }
      }
    }
  });

  if (!count) {
    return { error: "Stock count not found", status: 404 };
  }

  if (count.status !== StockCountStatus.PENDING_APPROVAL) {
    return {
      error: "Only pending stock counts can be approved",
      status: 409
    };
  }

  const difference =
    toMilli(count.countedQuantity.toFixed(3)) -
    toMilli(count.systemQuantity.toFixed(3));

  if (difference === 0n) {
    return {
      error: "Stock count has no difference to approve",
      status: 409
    };
  }

  const updated = await tx.stockCount.updateMany({
    where: {
      id: countId,
      status: StockCountStatus.PENDING_APPROVAL
    },
    data: { status: StockCountStatus.APPROVED }
  });

  if (updated.count !== 1) {
    return {
      error: "Stock count has already been processed",
      status: 409
    };
  }

  const movement = await tx.stockMovement.create({
    data: {
      companyId,
      itemId: count.itemId,
      locationId: count.locationId,
      movementType: StockMovementType.ADJUSTMENT,
      signedQuantity: formatMilli(difference),
      actorRef,
      sourceRef: `stock-count:${count.id}`
    }
  });

  return {
    countId: count.id,
    countStatus: StockCountStatus.APPROVED,
    difference: formatMilli(difference),
    movement
  };
});

if ("error" in result) {
  response.status(result.status ?? 500).json({ error: result.error });
  return;
}

response.json(result);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes(
            "Stock movement would make on-hand quantity negative"
          )
        ) {
          response.status(409).json({
            error: "Adjustment would make stock on hand negative"
          });
          return;
        }

        console.error("Could not approve stock count", error);
        response.status(500).json({
          error: "Could not approve stock count"
        });
      }
    }
  );

  return router;
}
