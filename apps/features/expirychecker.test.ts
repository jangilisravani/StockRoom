import { checkMedicineExpiry } from "./expirychecker";

const medicine = {
  name: "Paracetamol",
  batchNumber: "B101",
  expiryDate: new Date(
    Date.now() + 30 * 24 * 60 * 60 * 1000
  ).toISOString(),
};

console.log(
  "Expiry within 60 days:",
  checkMedicineExpiry(medicine)
);
