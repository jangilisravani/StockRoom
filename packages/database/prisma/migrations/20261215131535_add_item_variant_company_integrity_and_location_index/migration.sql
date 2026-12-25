/*
  Warnings:

  - A unique constraint covering the columns `[companyId,id]` on the table `items` will be added. If there are existing duplicate values, this will fail.

*/
-- DropForeignKey
ALTER TABLE "ItemVariant" DROP CONSTRAINT "ItemVariant_itemId_fkey";

-- CreateIndex
CREATE INDEX "Location_siteId_idx" ON "Location"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "items_companyId_id_key" ON "items"("companyId", "id");

-- AddForeignKey
ALTER TABLE "ItemVariant" ADD CONSTRAINT "ItemVariant_companyId_itemId_fkey" FOREIGN KEY ("companyId", "itemId") REFERENCES "items"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
