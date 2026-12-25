CREATE FUNCTION "stock_movements_check_location_company"() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM "Location" l
        JOIN "Site" s ON s."id" = l."siteId"
        WHERE l."id" = NEW."locationId"
          AND s."companyId" = NEW."companyId"
    ) THEN
        RAISE EXCEPTION 'Stock movement location must belong to its company'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_movements_location_company_check"
    BEFORE INSERT OR UPDATE OF "companyId", "locationId" ON "stock_movements"
    FOR EACH ROW EXECUTE FUNCTION "stock_movements_check_location_company"();

CREATE TRIGGER "stock_movements_no_truncate"
    BEFORE TRUNCATE ON "stock_movements"
    FOR EACH STATEMENT EXECUTE FUNCTION "stock_movements_reject_mutation"();
