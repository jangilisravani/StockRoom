import type { Request } from "express";
import { prisma } from "@stockroom/database";

const DEVELOPMENT_ACTOR = "stockroom-local-test-actor";

export async function resolveDevelopmentActor(
  request: Request,
  companyId: string
): Promise<string | null> {
  const isDemoMode = process.env.STOCKROOM_DEMO_MODE === "true";

  if (process.env.NODE_ENV !== "development" && !isDemoMode) {
    return null;
  }

  const actorRef = request.header("x-actor-ref")?.trim();

  if (actorRef !== DEVELOPMENT_ACTOR) {
    return null;
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true }
  });

  if (!company) {
    return null;
  }

  return DEVELOPMENT_ACTOR;
}