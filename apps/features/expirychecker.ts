export interface Medicine {
  name: string;
  batchNumber: string;
  expiryDate: string;
}

export function checkMedicineExpiry(medicine: Medicine): boolean {
  const today = new Date();
  const expiry = new Date(medicine.expiryDate);

  if (isNaN(expiry.getTime())) {
    throw new Error("Invalid expiry date");
  }

  const timeDifference = expiry.getTime() - today.getTime();

  const daysRemaining = Math.ceil(
    timeDifference / (1000 * 60 * 60 * 24)
  );

  return daysRemaining >= 0 && daysRemaining <= 60;
}
