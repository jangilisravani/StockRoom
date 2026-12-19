
import { prisma } from "@stockroom/database";
import type { MappedItem } from "./map-client-row.js";

type InsertResult =
  | { status: "inserted"; itemId: string }
  | { status: "already_exists"; itemId: string }
  | { status: "conflict"; reason: string };

export async function insertClientItem(
  companyId: string,
  item: MappedItem,
): Promise<InsertResult> {
  if (!companyId) {
    throw new Error("Company ID is required");
  }

  if (!item.itemName.trim()) {
    return {
      status: "conflict",
      reason: "Item name is missing",
    };
  }

  if (item.barcode) {
    const existing = await prisma.item.findFirst({
      where: {
        companyId,
        barcode: item.barcode,
      },
    });

    if (existing) {
      if (
        existing.itemName === item.itemName &&
        existing.genericName === item.genericName &&
        existing.manufacturer === item.manufacturer &&
        existing.pack === item.pack
      ) {
        return {
          status: "already_exists",
          itemId: existing.id,
        };
      }

      return {
        status: "conflict",
        reason: "Barcode already belongs to a different item",
      };
    }
  } else {
    const existing = await prisma.item.findFirst({
      where: {
        companyId,
        itemName: item.itemName,
        genericName: item.genericName,
        manufacturer: item.manufacturer,
        pack: item.pack,
        barcode: null,
      },
    });

    if (existing) {
      return {
        status: "already_exists",
        itemId: existing.id,
      };
    }
  }

  try {
    const created = await prisma.item.create({
      data: {
        companyId,
        itemName: item.itemName,
        genericName: item.genericName,
        manufacturer: item.manufacturer,
        pack: item.pack,
        barcode: item.barcode,
      },
    });

    return {
      status: "inserted",
      itemId: created.id,
    };
  } catch (error) {
    if (
      item.barcode &&
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      const existing = await prisma.item.findFirst({
        where: {
          companyId,
          barcode: item.barcode,
        },
      });

      if (existing) {
        if (
          existing.itemName === item.itemName &&
          existing.genericName === item.genericName &&
          existing.manufacturer === item.manufacturer &&
          existing.pack === item.pack
        ) {
          return {
            status: "already_exists",
            itemId: existing.id,
          };
        }

        return {
          status: "conflict",
          reason: "Barcode already belongs to a different item",
        };
      }
    }

    throw error;
  }
}
