import { PrismaClient } from "@prisma/client";
import { configureLocalEnvironment } from "../src/environment.js";

configureLocalEnvironment();

const prisma = new PrismaClient();

const companyId = "3923aa28-e669-471e-b8e6-4b384f6146df";

const sites = [
  {
    id: "2cfde99d-b968-42c2-82ab-e6668c9dcbf9",
    name: "Store 01",
    locationId: "location-2cfde99d-b968-42c2-82ab-e6668c9dcbf9",
  },
  {
    id: "6437916c-75e0-479f-a0af-978e7767aa04",
    name: "Store 02",
    locationId: "location-6437916c-75e0-479f-a0af-978e7767aa04",
  },
  {
    id: "ebf8ab91-4d60-4564-a933-001160a55818",
    name: "Store 03",
    locationId: "location-ebf8ab91-4d60-4564-a933-001160a55818",
  },
  {
    id: "bde8c859-4801-49aa-b3b6-1dbd87a1f5c3",
    name: "Store 04",
    locationId: "location-bde8c859-4801-49aa-b3b6-1dbd87a1f5c3",
  },
  {
    id: "b48eccf5-f2a4-4ee4-9c2f-b89947c867e7",
    name: "Store 05",
    locationId: "location-b48eccf5-f2a4-4ee4-9c2f-b89947c867e7",
  },
  {
    id: "3725d539-cd7c-47f3-a7d4-b1be14cb8365",
    name: "Store 06",
    locationId: "location-3725d539-cd7c-47f3-a7d4-b1be14cb8365",
  },
  {
    id: "57cfa18b-dd2d-47a0-9d7a-377242ca20c8",
    name: "Satpur Warehouse",
    locationId: "location-57cfa18b-dd2d-47a0-9d7a-377242ca20c8",
  },
];

async function main() {
  // Check whether these Site IDs already belong to another company.
  const existingSites = await prisma.site.findMany({
    where: {
      id: { in: sites.map((site) => site.id) },
    },
  });

  const conflictingSite = existingSites.find(
    (site) => site.companyId !== companyId,
  );

  if (conflictingSite) {
    throw new Error(
      `Site ID ${conflictingSite.id} belongs to another company.`,
    );
  }

  // Create or reuse the company.
  const company = await prisma.company.upsert({
    where: { id: companyId },
    update: {},
    create: {
      id: companyId,
      name: "Greenkettle Pharmacy Group",
    },
  });

  // Create or reuse the seven sites and their locations.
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

  console.log("Greenkettle company, sites, and locations seeded successfully.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });