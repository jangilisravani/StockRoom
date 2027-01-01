import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

export {
  PrismaClient,
  StockMovementType,
  StockTransferStatus,
  StockCountStatus
} from "@prisma/client";