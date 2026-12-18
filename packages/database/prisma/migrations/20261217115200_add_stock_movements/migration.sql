CREATE TYPE "StockMovementType" AS ENUM (
    'OPENING_STOCK',
    'RECEIPT',
    'ISSUE',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'ADJUSTMENT'
);

CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "movementType" "StockMovementType" NOT NULL,
    "signedQuantity" DECIMAL(18,3) NOT NULL,
    "actorRef" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "batchNumber" TEXT,
    "expiryDate" DATE,
    "unitCost" DECIMAL(18,4),
    "sourceRef" TEXT,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movements_quantity_check" CHECK (
        "signedQuantity" <> 0 AND (
            ("movementType" IN ('OPENING_STOCK', 'RECEIPT', 'TRANSFER_IN') AND "signedQuantity" > 0)
            OR ("movementType" IN ('ISSUE', 'TRANSFER_OUT') AND "signedQuantity" < 0)
            OR "movementType" = 'ADJUSTMENT'
        )
    ),
    CONSTRAINT "stock_movements_actor_check" CHECK (length(trim("actorRef")) > 0),
    CONSTRAINT "stock_movements_unit_cost_check" CHECK ("unitCost" IS NULL OR "unitCost" >= 0)
);

CREATE UNIQUE INDEX "stock_movements_companyId_sourceRef_key"
    ON "stock_movements"("companyId", "sourceRef");

CREATE INDEX "stock_movements_companyId_itemId_locationId_createdAt_idx"
    ON "stock_movements"("companyId", "itemId", "locationId", "createdAt");

ALTER TABLE "stock_movements"
    ADD CONSTRAINT "stock_movements_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_movements"
    ADD CONSTRAINT "stock_movements_companyId_itemId_fkey"
    FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_movements"
    ADD CONSTRAINT "stock_movements_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "stock_movements_reject_mutation"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Stock movements are append-only'
        USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_movements_append_only"
    BEFORE UPDATE OR DELETE ON "stock_movements"
    FOR EACH ROW EXECUTE FUNCTION "stock_movements_reject_mutation"();
