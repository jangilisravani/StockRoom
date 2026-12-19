import { Queue } from "bullmq";
import { Redis } from "ioredis";

const connection = new Redis(
  process.env.REDIS_URL ?? "redis://localhost:6379",
  { maxRetriesPerRequest: null },
);

export const stockroomQueue = new Queue("stockroom", { connection });
console.log("StockRoom queue initialized");

stockroomQueue.getJobCounts().then((counts) => {
  console.log("Queue job counts:", counts);
});
stockroomQueue.getFailed().then((jobs) => {
  for (const job of jobs) {
    console.log("Failed job:", job.id);
    console.log("Failure reason:", job.failedReason);
  }
});stockroomQueue.getCompleted().then((jobs) => {
  for (const job of jobs) {
    console.log("Completed job:", job.id);
    console.log("Result:", job.returnvalue);
  }
});