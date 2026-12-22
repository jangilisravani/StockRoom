CREATE TYPE "StockTransferStatus" AS ENUM ('DRAFT', 'DISPATCHED', 'RECEIVED');

CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sourceLocationId" TEXT NOT NULL,
    "destinationLocationId" TEXT NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'DRAFT',
    "createdByRef" TEXT NOT NULL,
    "dispatchedByRef" TEXT,
    "receivedByRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatchedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_transfers_distinct_locations_check"
        CHECK ("sourceLocationId" <> "destinationLocationId"),
    CONSTRAINT "stock_transfers_created_by_check"
        CHECK (length(trim("createdByRef")) > 0),
    CONSTRAINT "stock_transfers_dispatched_by_check"
        CHECK ("dispatchedByRef" IS NULL OR length(trim("dispatchedByRef")) > 0),
    CONSTRAINT "stock_transfers_received_by_check"
        CHECK ("receivedByRef" IS NULL OR length(trim("receivedByRef")) > 0)
);

CREATE TABLE "stock_transfer_lines" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "batchNumber" TEXT,
    "expiryDate" DATE,
    "unitCost" DECIMAL(18,4),

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_transfer_lines_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "stock_transfer_lines_unit_cost_check"
        CHECK ("unitCost" IS NULL OR "unitCost" >= 0)
);

CREATE UNIQUE INDEX "stock_transfers_companyId_id_key"
    ON "stock_transfers"("companyId", "id");
CREATE INDEX "stock_transfers_companyId_status_dispatchedAt_idx"
    ON "stock_transfers"("companyId", "status", "dispatchedAt");
CREATE INDEX "stock_transfer_lines_companyId_transferId_idx"
    ON "stock_transfer_lines"("companyId", "transferId");
CREATE INDEX "stock_transfer_lines_companyId_itemId_idx"
    ON "stock_transfer_lines"("companyId", "itemId");

ALTER TABLE "stock_transfers"
    ADD CONSTRAINT "stock_transfers_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfers"
    ADD CONSTRAINT "stock_transfers_sourceLocationId_fkey"
    FOREIGN KEY ("sourceLocationId") REFERENCES "Location"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfers"
    ADD CONSTRAINT "stock_transfers_destinationLocationId_fkey"
    FOREIGN KEY ("destinationLocationId") REFERENCES "Location"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_lines"
    ADD CONSTRAINT "stock_transfer_lines_companyId_transferId_fkey"
    FOREIGN KEY ("companyId", "transferId") REFERENCES "stock_transfers"("companyId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_lines"
    ADD CONSTRAINT "stock_transfer_lines_companyId_itemId_fkey"
    FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "stock_transfers_check_locations"() RETURNS trigger AS $$
BEGIN
    IF NEW."sourceLocationId" = NEW."destinationLocationId" THEN
        RAISE EXCEPTION 'Transfer source and destination must differ'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM "Location" l
        JOIN "Site" s ON s."id" = l."siteId"
        WHERE l."id" = NEW."sourceLocationId"
          AND s."companyId" = NEW."companyId"
    ) OR NOT EXISTS (
        SELECT 1
        FROM "Location" l
        JOIN "Site" s ON s."id" = l."siteId"
        WHERE l."id" = NEW."destinationLocationId"
          AND s."companyId" = NEW."companyId"
    ) THEN
        RAISE EXCEPTION 'Transfer locations must belong to its company'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfers_location_company_check"
    BEFORE INSERT OR UPDATE OF "companyId", "sourceLocationId", "destinationLocationId"
    ON "stock_transfers"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_check_locations"();

CREATE FUNCTION "stock_transfers_check_transition"() RETURNS trigger AS $$
BEGIN
    IF OLD."status" = NEW."status" THEN
        RAISE EXCEPTION 'Transfer updates must change status'
            USING ERRCODE = '23514';
    END IF;

    IF OLD."status" = 'DRAFT' AND NEW."status" = 'DISPATCHED'
       AND NEW."dispatchedAt" IS NOT NULL AND NEW."dispatchedByRef" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'DISPATCHED' AND NEW."status" = 'RECEIVED'
       AND NEW."receivedAt" IS NOT NULL AND NEW."receivedByRef" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Invalid stock transfer state transition'
        USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfers_valid_transition"
    BEFORE UPDATE OF "status" ON "stock_transfers"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_check_transition"();

CREATE FUNCTION "stock_transfer_lines_draft_only"() RETURNS trigger AS $$
DECLARE
    transfer_status "StockTransferStatus";
    transfer_company_id TEXT;
    transfer_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        transfer_company_id := OLD."companyId";
        transfer_id := OLD."transferId";
    ELSE
        transfer_company_id := NEW."companyId";
        transfer_id := NEW."transferId";
    END IF;

    SELECT "status" INTO transfer_status
    FROM "stock_transfers"
    WHERE "companyId" = transfer_company_id
      AND "id" = transfer_id
    FOR UPDATE;

    IF transfer_status IS DISTINCT FROM 'DRAFT' THEN
        RAISE EXCEPTION 'Transfer lines can only change while the transfer is a draft'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfer_lines_draft_only"
    BEFORE INSERT OR UPDATE OR DELETE ON "stock_transfer_lines"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfer_lines_draft_only"();
