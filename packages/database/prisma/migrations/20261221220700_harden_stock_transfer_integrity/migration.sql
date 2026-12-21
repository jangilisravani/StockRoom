CREATE OR REPLACE FUNCTION "stock_transfers_check_locations"() RETURNS trigger AS $$
BEGIN
    IF NEW."sourceLocationId" = NEW."destinationLocationId" THEN
        RAISE EXCEPTION 'Transfer source and destination must differ'
            USING ERRCODE = '23514';
    END IF;

    PERFORM l."id"
    FROM "Location" l
    JOIN "Site" s ON s."id" = l."siteId"
    WHERE l."id" IN (NEW."sourceLocationId", NEW."destinationLocationId")
    ORDER BY l."id"
    FOR SHARE OF l, s;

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

CREATE FUNCTION "stock_transfers_prevent_location_reassignment"() RETURNS trigger AS $$
BEGIN
    IF NEW."siteId" IS DISTINCT FROM OLD."siteId" AND EXISTS (
        SELECT 1
        FROM "stock_transfers" t
        JOIN "Site" s ON s."id" = NEW."siteId"
        WHERE (t."sourceLocationId" = NEW."id"
            OR t."destinationLocationId" = NEW."id")
          AND t."companyId" IS DISTINCT FROM s."companyId"
    ) THEN
        RAISE EXCEPTION 'Location reassignment would violate stock transfer company ownership'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfers_location_reassignment_check"
    BEFORE UPDATE OF "siteId" ON "Location"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_prevent_location_reassignment"();

CREATE FUNCTION "stock_transfers_prevent_site_reassignment"() RETURNS trigger AS $$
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

CREATE TRIGGER "stock_transfers_site_reassignment_check"
    BEFORE UPDATE OF "companyId" ON "Site"
    FOR EACH ROW EXECUTE FUNCTION "stock_transfers_prevent_site_reassignment"();

CREATE OR REPLACE FUNCTION "stock_transfer_lines_draft_only"() RETURNS trigger AS $$
DECLARE
    transfer_row RECORD;
    old_company_id TEXT;
    old_transfer_id TEXT;
    new_company_id TEXT;
    new_transfer_id TEXT;
    expected_count INTEGER;
    checked_count INTEGER := 0;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        old_company_id := OLD."companyId";
        old_transfer_id := OLD."transferId";
    END IF;
    IF TG_OP <> 'DELETE' THEN
        new_company_id := NEW."companyId";
        new_transfer_id := NEW."transferId";
    END IF;

    expected_count := 0;
    IF old_company_id IS NOT NULL THEN
        expected_count := expected_count + 1;
    END IF;
    IF new_company_id IS NOT NULL
       AND (new_company_id, new_transfer_id)
           IS DISTINCT FROM (old_company_id, old_transfer_id) THEN
        expected_count := expected_count + 1;
    END IF;

    FOR transfer_row IN
        SELECT t."companyId", t."id", t."status"
        FROM "stock_transfers" t
        WHERE (t."companyId" = old_company_id AND t."id" = old_transfer_id)
           OR (t."companyId" = new_company_id AND t."id" = new_transfer_id)
        ORDER BY t."companyId", t."id"
        FOR UPDATE
    LOOP
        checked_count := checked_count + 1;
        IF transfer_row."status" IS DISTINCT FROM 'DRAFT' THEN
            RAISE EXCEPTION 'Transfer lines can only change while the transfer is a draft'
                USING ERRCODE = '23514';
        END IF;
    END LOOP;

    IF checked_count <> expected_count THEN
        RAISE EXCEPTION 'Transfer line parent does not exist'
            USING ERRCODE = '23503';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "stock_transfer_lines_reject_truncate"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Stock transfer lines cannot be truncated'
        USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_transfer_lines_no_truncate"
    BEFORE TRUNCATE ON "stock_transfer_lines"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_transfer_lines_reject_truncate"();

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
        IF NOT EXISTS (
            SELECT 1
            FROM "stock_transfer_lines" line
            WHERE line."companyId" = NEW."companyId"
              AND line."transferId" = NEW."id"
        ) THEN
            RAISE EXCEPTION 'A transfer must have at least one line before dispatch'
                USING ERRCODE = '23514';
        END IF;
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
       AND NEW."receivedByRef" IS NOT NULL
       AND NEW."receivedAt" >= OLD."dispatchedAt" THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Invalid stock transfer state transition'
        USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
