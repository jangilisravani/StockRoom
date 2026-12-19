
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type ImportRowResult = {
  rowNumber: number;
  status: "loaded" | "corrected" | "skipped";
  reason: string;
  warnings?: string[];
  openingStockStatus?: "pending" | "imported" | "failed";
};

export type ImportReport = {
  totalRows: number;
  loaded: number;
  corrected: number;
  skipped: number;
  rows: ImportRowResult[];
};

export function createImportReport(
  rows: ImportRowResult[],
): ImportReport {
  return {
    totalRows: rows.length,
    loaded: rows.filter((row) => row.status === "loaded").length,
    corrected: rows.filter((row) => row.status === "corrected").length,
    skipped: rows.filter((row) => row.status === "skipped").length,
    rows,
  };
}

export async function saveImportReport(
  report: ImportReport,
  filePath: string,
): Promise<void> {
  const escapeCsv = (value: string | number) =>
    `"${String(value).replace(/"/g, '""')}"`;

  const lines = [
    ["Row Number", "Status", "Reason", "Warnings", "Opening Stock Status"].join(","),
    ...report.rows.map((row) =>
      [
        escapeCsv(row.rowNumber),
        escapeCsv(row.status),
        escapeCsv(row.reason),
        escapeCsv((row.warnings ?? []).join("; ")),
        escapeCsv(row.openingStockStatus ?? "not prepared"),
      ].join(","),
    ),
  ];

  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, lines.join("\n"), "utf8");
}
