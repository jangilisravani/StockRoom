
import XLSX from "xlsx";

export function readClientFile(filePath: string) {
  // Read the Excel workbook
  const workbook = XLSX.readFile(filePath);

  // Get the first worksheet
  const sheetName = workbook.SheetNames[0];

  if (!sheetName) {
    throw new Error("Excel file has no worksheets");
  }

  const worksheet = workbook.Sheets[sheetName];

  // Convert worksheet rows into JavaScript objects
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    worksheet,
    {
      defval: null,
    },
  );

  console.log("Total data rows:", rows.length);

  return rows.map((row, index) => ({
    rowNumber: index + 2,
    data: row,
  }));
}
