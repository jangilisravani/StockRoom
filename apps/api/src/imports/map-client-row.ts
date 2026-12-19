
type ClientRow = Record<string, unknown>;

export type MappedItem = {
  itemName: string;
  genericName: string | null;
  manufacturer: string | null;
  pack: string | null;
  barcode: string | null;
};

function cleanValue(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const cleaned = String(value).trim();

  return cleaned === "" ? null : cleaned;
}

export function mapClientRow(row: ClientRow): MappedItem {
  return {
    itemName: String(row.ITEM_NM ?? "").trim(),
    genericName: cleanValue(row.GEN_NM),
    manufacturer: cleanValue(row.MFR),
    pack: cleanValue(row.PK),
    barcode: cleanValue(row.BARCD),
  };
}
