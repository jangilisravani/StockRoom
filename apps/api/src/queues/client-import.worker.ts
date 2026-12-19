
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { resolve } from "node:path";

import {
  createImportReport,
  saveImportReport,
  type ImportRowResult,
} from "../imports/client-import-report.js";

import { readClientFile } from "../imports/read-client-file.js";
import { validateClientRow } from "../imports/validate-client-row.js";
import { mapClientRow } from "../imports/map-client-row.js";
import { insertClientItem } from "../imports/insert-client-item.js";

import {
  mapOpeningStock,
  createOpeningStockSourceRef,
} from "../imports/map-opening-stock.js";

const connection = new Redis(
  process.env.REDIS_URL ?? "redis://localhost:6379",
  { maxRetriesPerRequest: null },
);

type ClientImportJob = {
  filePath: string;
  fileName: string;
  companyId: string;
};

export const clientImportWorker = new Worker<ClientImportJob>(
  "stockroom",
  async (job) => {
    if (job.name !== "client-data-import") {
      return;
    }

    const { filePath, fileName, companyId } = job.data;

    if (!companyId) {
      throw new Error("Company ID is required for client import");
    }

    console.log("Starting client data import...");

    const rows = readClientFile(filePath);
    const reportRows: ImportRowResult[] = [];

    for (const row of rows) {
      const validation = validateClientRow(row.data);
      const warnings = validation.warnings ?? [];

      if (validation.status === "skipped") {
        reportRows.push({
          rowNumber: row.rowNumber,
          status: "skipped",
          reason: validation.reason ?? "Row validation failed",
          warnings,
        });
        continue;
      }

      try {
        const correctedData = validation.correctedData ?? row.data;
        const item = mapClientRow(correctedData);

        const result = await insertClientItem(companyId, item);

        if (result.status === "conflict") {
          reportRows.push({
            rowNumber: row.rowNumber,
            status: "skipped",
            reason: result.reason,
            warnings,
          });
          continue;
        }

        const itemId = result.itemId;

        const openingStocks = mapOpeningStock(correctedData);

        const openingStockStatus =
          openingStocks.length > 0 ? "pending" as const : undefined;

        for (const stock of openingStocks) {
          const sourceRef = createOpeningStockSourceRef(
            fileName,
            row.rowNumber,
            stock.locationId,
          );

          console.log("Opening stock prepared:", {
            itemId,
            locationId: stock.locationId,
            quantity: stock.quantity,
            sourceRef,
          });
        }

        if (validation.status === "corrected") {
          reportRows.push({
            rowNumber: row.rowNumber,
            status: "corrected",
            reason: validation.reason ?? "Row corrected and processed",
            openingStockStatus,
            warnings,
          });
        } else {
          reportRows.push({
            rowNumber: row.rowNumber,
            status: "loaded",
            reason:
              result.status === "already_exists"
                ? "Item already exists; duplicate not created"
                : "Item inserted successfully",
            openingStockStatus,
            warnings,
          });
        }
      } catch (error) {
        reportRows.push({
          rowNumber: row.rowNumber,
          status: "skipped",
          reason:
            error instanceof Error
              ? `Database insertion failed: ${error.message}`
              : "Unknown database insertion error",
          warnings,
        });
      }
    }

    const report = createImportReport(reportRows);

    const reportPath = resolve(
      "uploads",
      "reports",
      `client-import-${job.id}.csv`,
    );

    await saveImportReport(report, reportPath);

    console.log("Client import completed");
    console.log("Total rows:", report.totalRows);
    console.log("Loaded:", report.loaded);
    console.log("Corrected:", report.corrected);
    console.log("Skipped:", report.skipped);
    console.log("CSV report:", reportPath);

    return {
      totalRows: report.totalRows,
      loaded: report.loaded,
      corrected: report.corrected,
      skipped: report.skipped,
      reportPath,
    };
  },
  { connection },
);
