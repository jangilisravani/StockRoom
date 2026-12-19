
type ClientRow = Record<string, unknown>;

export type OpeningStock = {
  locationId: string;
  quantity: number;
};

const stockColumns = [
  {
    column: "QTY_S01",
    locationId: "location-2cfde99d-b968-42c2-82ab-e6668c9dcbf9",
  },
  {
    column: "QTY_S02",
    locationId: "location-6437916c-75e0-479f-a0af-978e7767aa04",
  },
  {
    column: "QTY_S03",
    locationId: "location-ebf8ab91-4d60-4564-a933-001160a55818",
  },
  {
    column: "QTY_S04",
    locationId: "location-bde8c859-4801-49aa-b3b6-1dbd87a1f5c3",
  },
  {
    column: "QTY_S05",
    locationId: "location-b48eccf5-f2a4-4ee4-9c2f-b89947c867e7",
  },
  {
    column: "QTY_S06",
    locationId: "location-3725d539-cd7c-47f3-a7d4-b1be14cb8365",
  },
  {
    column: "QTY_WH",
    locationId: "location-57cfa18b-dd2d-47a0-9d7a-377242ca20c8",
  },
];

export function mapOpeningStock(row: ClientRow): OpeningStock[] {
  const openingStocks: OpeningStock[] = [];

  for (const stock of stockColumns) {
    const value = Number(row[stock.column] ?? 0);

    if (Number.isFinite(value) && value > 0) {
      openingStocks.push({
        locationId: stock.locationId,
        quantity: value,
      });
    }
  }

  return openingStocks;
}

export function createOpeningStockSourceRef(
  fileName: string,
  rowNumber: number,
  locationId: string,
): string {
  return `client-import:${fileName}:row-${rowNumber}:${locationId}`;
}