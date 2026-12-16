
type ClientRow = Record<string, unknown>;

type ValidationResult = {
  status: "valid" | "skipped";
  reason?: string;
};
function isValidExpiryFormat(value: unknown): boolean {
  if (value === null || value === undefined || value === "") {
    return false;
  }

  const expiry = String(value).trim();

  if (/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) {
    return true;
  }

  if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{4}$/i.test(expiry)) {
    return true;
  }

  const dateMatch = expiry.match(/^(\d{2})-(\d{2})-(\d{4})$/);

  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const year = Number(dateMatch[3]);

    const date = new Date(Date.UTC(year, month - 1, day));

    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }

  return false;
}

export function validateClientRow(row: ClientRow): ValidationResult {
  const itemName = String(row.ITEM_NM ?? "").trim();

  if (!itemName) {
    return {
      status: "skipped",
      reason: "Item name is missing",
    };
  } 
   if (!isValidExpiryFormat(row.EXP)) {
    return {
      status: "skipped",
      reason: "Invalid or missing expiry date format",
    };
  }


  return {
    status: "valid",
  };
}
