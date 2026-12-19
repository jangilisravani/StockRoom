
type ClientRow = Record<string, unknown>;

export type ValidationResult = {
  status: "valid" | "corrected" | "skipped";
  reason?: string;
  correctedData?: ClientRow;
  warnings?: string[];
};

// Normalize different expiry formats into DD-MM-YYYY
function normalizeExpiry(value: unknown): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const expiry = String(value).trim();

  // MM/YY → last day of that month
  const shortMatch = expiry.match(/^(0[1-9]|1[0-2])\/(\d{2})$/);

  if (shortMatch) {
    const month = Number(shortMatch[1]);
    const year = 2000 + Number(shortMatch[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

    return `${String(lastDay).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`;
  }

  // Mon-YYYY → last day of that month
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  const monthMatch = expiry.match(
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{4})$/i
  );

  if (monthMatch) {
    const month = monthNames.findIndex(
      (name) => name.toLowerCase() === monthMatch[1].toLowerCase()
    ) + 1;

    const year = Number(monthMatch[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

    return `${String(lastDay).padStart(2, "0")}-${String(month).padStart(2, "0")}-${year}`;
  }

  // DD-MM-YYYY → validate actual calendar date
  const dateMatch = expiry.match(/^(\d{2})-(\d{2})-(\d{4})$/);

  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const year = Number(dateMatch[3]);

    const date = new Date(Date.UTC(year, month - 1, day));

    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return expiry;
    }
  }

  return null;
}

// Check whether the expiry date is in the past
function isExpired(expiry: string): boolean {
  const [day, month, year] = expiry.split("-").map(Number);

  const expiryDate = Date.UTC(year, month - 1, day);

  const today = new Date();
  const todayDate = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );

  return expiryDate < todayDate;
}

// Find negative opening-stock quantities
function findNegativeQuantities(row: ClientRow): string[] {
  const warnings: string[] = [];

  const quantityFields = [
    "QTY_S01",
    "QTY_S02",
    "QTY_S03",
    "QTY_S04",
    "QTY_S05",
    "QTY_S06",
    "QTY_WH",
  ];

  for (const field of quantityFields) {
    const value = row[field];

    if (value === null || value === undefined || value === "") {
      continue;
    }

    const quantity = Number(value);

    if (!Number.isFinite(quantity)) {
      warnings.push(`Invalid opening quantity in ${field}: ${value}`);
      continue;
    }

    if (quantity < 0) {
      warnings.push(
        `Negative opening quantity in ${field}: ${quantity}`
      );
    }
  }

  return warnings;
}

// Validate item data separately from opening-stock expiry
export function validateClientRow(row: ClientRow): ValidationResult {
  const itemName = String(row.ITEM_NM ?? "").trim();

  // Item name is mandatory
  if (!itemName) {
    return {
      status: "skipped",
      reason: "Item name is missing",
    };
  }

  const warnings = findNegativeQuantities(row);
  const normalizedExpiry = normalizeExpiry(row.EXP);

  // Missing or invalid expiry should not automatically skip the item
  if (!normalizedExpiry) {
    const expiryValue = String(row.EXP ?? "").trim();

    warnings.push(
      expiryValue
        ? "Invalid expiry date; opening stock needs review"
        : "Missing expiry date; opening stock needs review",
    );
  } else if (isExpired(normalizedExpiry)) {
    warnings.push("Stock has an expired expiry date");
  }

  const correctedData: ClientRow = {
    ...row,
    ITEM_NM: itemName,
  };

  if (normalizedExpiry) {
    correctedData.EXP = normalizedExpiry;
  }

  // Report expiry normalization as a correction
  if (
    normalizedExpiry &&
    normalizedExpiry !== String(row.EXP).trim()
  ) {
    return {
      status: "corrected",
      reason: "Expiry date normalized to DD-MM-YYYY",
      correctedData,
      warnings,
    };
  }

  return {
    status: "valid",
    correctedData,
    warnings,
  };
}
