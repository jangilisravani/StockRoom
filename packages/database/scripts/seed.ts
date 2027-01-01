import { PrismaClient, StockMovementType } from "@prisma/client";
import { configureLocalEnvironment } from "../src/environment.js";

configureLocalEnvironment();

const prisma = new PrismaClient();

const companyId = "3923aa28-e669-471e-b8e6-4b384f6146df";
const actorRef = "stockroom-demo-seed";

const sites = [
  { id: "2cfde99d-b968-42c2-82ab-e6668c9dcbf9", name: "Store 01", locationId: "location-2cfde99d-b968-42c2-82ab-e6668c9dcbf9" },
  { id: "6437916c-75e0-479f-a0af-978e7767aa04", name: "Store 02", locationId: "location-6437916c-75e0-479f-a0af-978e7767aa04" },
  { id: "ebf8ab91-4d60-4564-a933-001160a55818", name: "Store 03", locationId: "location-ebf8ab91-4d60-4564-a933-001160a55818" },
  { id: "bde8c859-4801-49aa-b3b6-1dbd87a1f5c3", name: "Store 04", locationId: "location-bde8c859-4801-49aa-b3b6-1dbd87a1f5c3" },
  { id: "b48eccf5-f2a4-4ee4-9c2f-b89947c867e7", name: "Store 05", locationId: "location-b48eccf5-f2a4-4ee4-9c2f-b89947c867e7" },
  { id: "3725d539-cd7c-47f3-a7d4-b1be14cb8365", name: "Store 06", locationId: "location-3725d539-cd7c-47f3-a7d4-b1be14cb8365" },
  { id: "57cfa18b-dd2d-47a0-9d7a-377242ca20c8", name: "Satpur Warehouse", locationId: "location-57cfa18b-dd2d-47a0-9d7a-377242ca20c8" },
];

const demoMedicines = [
  { itemName: "Paracetamol 500mg", genericName: "Paracetamol", manufacturer: "ABC Pharma", form: "Tablet", strength: "500mg", pack: "10 tablets", barcode: "DEMO1001", quantity: 500, batch: "PCM2026A", expiry: "2028-06-30" },
  { itemName: "Amoxicillin 250mg", genericName: "Amoxicillin", manufacturer: "HealthCare Labs", form: "Capsule", strength: "250mg", pack: "10 capsules", barcode: "DEMO1002", quantity: 300, batch: "AMX2026A", expiry: "2028-08-31" },
  { itemName: "Cetirizine 10mg", genericName: "Cetirizine", manufacturer: "MediCare", form: "Tablet", strength: "10mg", pack: "10 tablets", barcode: "DEMO1003", quantity: 250, batch: "CTZ2026A", expiry: "2028-05-31" },
  { itemName: "Azithromycin 500mg", genericName: "Azithromycin", manufacturer: "ABC Pharma", form: "Tablet", strength: "500mg", pack: "3 tablets", barcode: "DEMO1004", quantity: 150, batch: "AZM2026A", expiry: "2028-09-30" },
  { itemName: "ORS Sachet", genericName: "Oral Rehydration Salts", manufacturer: "HealthCare Labs", form: "Powder", strength: "21.8g", pack: "1 sachet", barcode: "DEMO1005", quantity: 200, batch: "ORS2026A", expiry: "2028-04-30" },
];

async function main() {
  const existingSites = await prisma.site.findMany({
    where: { id: { in: sites.map((site) => site.id) } },
  });

  const conflictingSite = existingSites.find(
    (site) => site.companyId !== companyId,
  );

  if (conflictingSite) {
    throw new Error(`Site ID ${conflictingSite.id} belongs to another company.`);
  }

  const company = await prisma.company.upsert({
    where: { id: companyId },
    update: {},
    create: {
      id: companyId,
      name: "Greenkettle Pharmacy Group",
    },
  });

  for (const site of sites) {
    await prisma.site.upsert({
      where: { id: site.id },
      update: {},
      create: {
        id: site.id,
        name: site.name,
        companyId: company.id,
      },
    });

    await prisma.location.upsert({
      where: { id: site.locationId },
      update: {},
      create: {
        id: site.locationId,
        name: "Default Location",
        siteId: site.id,
      },
    });
  }

  const mainLocation = sites[0].locationId;

  for (const medicine of demoMedicines) {
    let item = await prisma.item.findFirst({
      where: {
        companyId,
        itemName: medicine.itemName,
      },
    });

    if (!item) {
      item = await prisma.item.create({
        data: {
          companyId,
          itemName: medicine.itemName,
          genericName: medicine.genericName,
          manufacturer: medicine.manufacturer,
          form: medicine.form,
          strength: medicine.strength,
          pack: medicine.pack,
          barcode: medicine.barcode,
          isActive: true,
        },
      });
    }

    const sourceRef = `DEMO-OPENING-${medicine.barcode}`;

    await prisma.stockMovement.upsert({
      where: {
        companyId_sourceRef: {
          companyId,
          sourceRef,
        },
      },
      update: {},
      create: {
        companyId,
        itemId: item.id,
        locationId: mainLocation,
        movementType: StockMovementType.OPENING_STOCK,
        signedQuantity: medicine.quantity,
        actorRef,
        batchNumber: medicine.batch,
        expiryDate: new Date(`${medicine.expiry}T00:00:00.000Z`),
        sourceRef,
      },
    });
  }

  console.log("StockRoom demo medicines and opening stock seeded successfully.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });