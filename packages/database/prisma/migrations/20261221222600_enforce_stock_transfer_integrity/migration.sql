CREATE TABLE "stock_transfer_ownership_guard" (
    "id" SMALLINT NOT NULL,
    "revision" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "stock_transfer_ownership_guard_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_transfer_ownership_guard_singleton_check" CHECK ("id" = 1)
);

INSERT INTO "stock_transfer_ownership_guard" ("id", "revision")
VALUES (1, 0);

CREATE FUNCTION "stock_transfer_ownership_write_lock"() RETURNS trigger AS $$
BEGIN
    UPDATE "stock_transfer_ownership_guard"
    SET "revision" = "revision" + 1
    WHERE "id" = 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Stock transfer ownership guard is missing'
            USING ERRCODE = '23514';
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfer_ownership_location_insert_lock"
    BEFORE INSERT ON "Location"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_ownership_write_lock"();

CREATE TRIGGER "stock_transfer_ownership_location_site_update_lock"
    BEFORE UPDATE OF "siteId" ON "Location"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_ownership_write_lock"();

CREATE TRIGGER "stock_transfer_ownership_site_company_update_lock"
    BEFORE UPDATE OF "companyId" ON "Site"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_ownership_write_lock"();

CREATE TRIGGER "stock_transfer_ownership_transfer_insert_lock"
    BEFORE INSERT ON "stock_transfers"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_ownership_write_lock"();

CREATE TRIGGER "stock_transfer_ownership_transfer_route_update_lock"
    BEFORE UPDATE OF "companyId", "sourceLocationId", "destinationLocationId"
    ON "stock_transfers"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_ownership_write_lock"();

CREATE OR REPLACE FUNCTION "stock_transfers_prevent_location_reassignment"() RETURNS trigger AS $$
DECLARE
    new_site_company_id TEXT;
BEGIN
    IF NEW."siteId" IS DISTINCT FROM OLD."siteId" THEN
        SELECT s."companyId" INTO new_site_company_id
        FROM "Site" s
        WHERE s."id" = NEW."siteId"
        FOR SHARE;

        IF EXISTS (
            SELECT 1
            FROM "stock_transfers" t
            WHERE (t."sourceLocationId" = NEW."id"
                OR t."destinationLocationId" = NEW."id")
              AND t."companyId" IS DISTINCT FROM new_site_company_id
        ) THEN
            RAISE EXCEPTION 'Location reassignment would violate stock transfer company ownership'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "stock_transfers_prevent_site_reassignment"() RETURNS trigger AS $$
BEGIN
    IF NEW."companyId" IS DISTINCT FROM OLD."companyId" AND EXISTS (
        SELECT 1
        FROM "Location" l
        JOIN "stock_transfers" t
          ON t."sourceLocationId" = l."id"
          OR t."destinationLocationId" = l."id"
        WHERE l."siteId" = NEW."id"
          AND t."companyId" IS DISTINCT FROM NEW."companyId"
    ) THEN
        RAISE EXCEPTION 'Site reassignment would violate stock transfer company ownership'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "stock_transfers_require_draft_on_insert"() RETURNS trigger AS $$
BEGIN
    IF NEW."status" IS DISTINCT FROM 'DRAFT' THEN
        RAISE EXCEPTION 'Stock transfers must be created as drafts'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfers_draft_on_insert"
    BEFORE INSERT ON "stock_transfers"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_require_draft_on_insert"();

CREATE FUNCTION "stock_transfers_verify_ledger_movements"() RETURNS trigger AS $$
DECLARE
    expected_movement_type "StockMovementType";
    expected_direction TEXT;
    expected_location_id TEXT;
    expected_source_ref TEXT;
    line RECORD;
    movement_count BIGINT;
    matching_movement_count BIGINT;
BEGIN
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'DISPATCHED' THEN
        expected_movement_type := 'TRANSFER_OUT';
        expected_direction := 'out';
        expected_location_id := NEW."sourceLocationId";
    ELSIF OLD."status" = 'DISPATCHED' AND NEW."status" = 'RECEIVED' THEN
        expected_movement_type := 'TRANSFER_IN';
        expected_direction := 'in';
        expected_location_id := NEW."destinationLocationId";
    ELSE
        RETURN NULL;
    END IF;

    FOR line IN
        SELECT l."id", l."itemId", l."quantity"
        FROM "stock_transfer_lines" l
        WHERE l."companyId" = NEW."companyId"
          AND l."transferId" = NEW."id"
    LOOP
        expected_source_ref :=
            'stock-transfer:' || NEW."id" || ':line:' || line."id" || ':' || expected_direction;

        SELECT COUNT(*),
               COUNT(*) FILTER (
                   WHERE m."movementType" = expected_movement_type
                     AND m."itemId" = line."itemId"
                     AND m."locationId" = expected_location_id
                     AND m."signedQuantity" = CASE
                         WHEN expected_direction = 'out' THEN -line."quantity"
                         ELSE line."quantity"
                     END
               )
        INTO movement_count, matching_movement_count
        FROM "stock_movements" m
        WHERE m."companyId" = NEW."companyId"
          AND m."sourceRef" = expected_source_ref;

        IF movement_count <> 1 OR matching_movement_count <> 1 THEN
            RAISE EXCEPTION 'Stock transfer ledger movements do not match transfer lines'
                USING ERRCODE = '23514';
        END IF;
    END LOOP;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "stock_transfers_ledger_consistency"
    AFTER UPDATE OF "status" ON "stock_transfers"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_verify_ledger_movements"();
