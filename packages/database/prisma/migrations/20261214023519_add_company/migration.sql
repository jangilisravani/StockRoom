-- CreateTable
CREATE TABLE "items" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "genericName" TEXT,
    "manufacturer" TEXT,
    "form" TEXT,
    "strength" TEXT,
    "pack" TEXT,
    "hsnCode" TEXT,
    "barcode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "items_companyId_itemName_idx" ON "items"("companyId", "itemName");

-- CreateIndex
CREATE INDEX "items_companyId_genericName_idx" ON "items"("companyId", "genericName");

-- CreateIndex
CREATE UNIQUE INDEX "items_companyId_barcode_key" ON "items"("companyId", "barcode");
