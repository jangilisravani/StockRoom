DROP TRIGGER "stock_transfers_valid_transition" ON "stock_transfers";

CREATE OR REPLACE FUNCTION "stock_transfers_check_transition"() RETURNS trigger AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."companyId" IS DISTINCT FROM OLD."companyId"
       OR NEW."sourceLocationId" IS DISTINCT FROM OLD."sourceLocationId"
       OR NEW."destinationLocationId" IS DISTINCT FROM OLD."destinationLocationId"
       OR NEW."createdByRef" IS DISTINCT FROM OLD."createdByRef"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
        RAISE EXCEPTION 'Stock transfer identity and route are immutable'
            USING ERRCODE = '23514';
    END IF;

    IF OLD."status" = 'DRAFT'
       AND NEW."status" = 'DISPATCHED'
       AND OLD."dispatchedAt" IS NULL
       AND OLD."dispatchedByRef" IS NULL
       AND OLD."receivedAt" IS NULL
       AND OLD."receivedByRef" IS NULL
       AND NEW."dispatchedAt" IS NOT NULL
       AND NEW."dispatchedByRef" IS NOT NULL
       AND NEW."receivedAt" IS NULL
       AND NEW."receivedByRef" IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'DISPATCHED'
       AND NEW."status" = 'RECEIVED'
       AND OLD."dispatchedAt" IS NOT NULL
       AND OLD."dispatchedByRef" IS NOT NULL
       AND NEW."dispatchedAt" IS NOT DISTINCT FROM OLD."dispatchedAt"
       AND NEW."dispatchedByRef" IS NOT DISTINCT FROM OLD."dispatchedByRef"
       AND OLD."receivedAt" IS NULL
       AND OLD."receivedByRef" IS NULL
       AND NEW."receivedAt" IS NOT NULL
       AND NEW."receivedByRef" IS NOT NULL THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Invalid stock transfer state transition'
        USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfers_valid_transition"
    BEFORE UPDATE ON "stock_transfers"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_check_transition"();
