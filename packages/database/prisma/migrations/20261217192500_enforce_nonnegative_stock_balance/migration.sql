DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "stock_movements"
        GROUP BY "companyId", "itemId", "locationId"
        HAVING SUM("signedQuantity") < 0
    ) THEN
        RAISE EXCEPTION 'Cannot enable nonnegative stock enforcement while negative balances exist';
    END IF;
END;
$$;

CREATE FUNCTION "stock_movements_prevent_negative_balance"() RETURNS trigger AS $$
DECLARE
    current_balance DECIMAL(18,3);
BEGIN
    PERFORM 1
    FROM "Location"
    WHERE "id" = NEW."locationId"
    FOR UPDATE;

    SELECT COALESCE(SUM("signedQuantity"), 0)
    INTO current_balance
    FROM "stock_movements"
    WHERE "companyId" = NEW."companyId"
      AND "itemId" = NEW."itemId"
      AND "locationId" = NEW."locationId";

    IF current_balance + NEW."signedQuantity" < 0 THEN
        RAISE EXCEPTION 'Stock movement would make on-hand quantity negative'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "stock_movements_prevent_negative_balance"
    BEFORE INSERT ON "stock_movements"
    FOR EACH ROW EXECUTE FUNCTION "stock_movements_prevent_negative_balance"();
