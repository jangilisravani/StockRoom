import type { Request } from "express";
import { prisma } from "@stockroom/database";

const DEVELOPMENT_ACTOR = "stockroom-local-test-actor";

export async function resolveDevelopmentActor(
  request: Request,
  companyId: string
): Promise<string | null> {
  if (process.env.NODE_ENV !== "development") {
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