import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

const rootEnvPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);

export function configureLocalEnvironment(): void {
  if (existsSync(rootEnvPath)) {
    loadEnvFile(rootEnvPath);
  }

  
  if (!process.env.DATABASE_URL) {
    const username = encodeURIComponent(process.env.POSTGRES_USER ?? "stockroom");
    const password = encodeURIComponent(
      process.env.POSTGRES_PASSWORD ?? "change-me-locally",
    );
    const database = encodeURIComponent(process.env.POSTGRES_DB ?? "stockroom");
    const postgresPort = process.env.POSTGRES_PORT ?? "5432";

    process.env.DATABASE_URL =
      `postgresql://${username}:${password}@127.0.0.1:${postgresPort}/${database}?schema=public`;
  }

  if (!process.env.REDIS_URL) {
    const redisPort = process.env.REDIS_PORT ?? "6379";
    process.env.REDIS_URL = `redis://127.0.0.1:${redisPort}`;
  }
}
