import "./config.js";
import app from "./app.js";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { prisma } from "@stockroom/database";
import { setSocketServer } from "./socket.js";

const port = Number(process.env.PORT ?? 3000);
const DEVELOPMENT_ACTOR = "stockroom-local-test-actor";

const httpServer = createServer(app);

const allowedOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : [])
];

export const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Origin not allowed by Socket.io CORS"));
      }
    },
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"]
  }
});

setSocketServer(io);

io.use(async (socket, next) => {
  try {
    const { companyId, actorRef } = socket.handshake.auth;

    const isDemoMode = process.env.STOCKROOM_DEMO_MODE === "true";

    if (
      (process.env.NODE_ENV !== "development" && !isDemoMode) ||
      actorRef !== DEVELOPMENT_ACTOR ||
      typeof companyId !== "string"
    ) {
      return next(new Error("Unauthorized socket connection"));
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true }
    });

    if (!company) {
      return next(new Error("Company not found"));
    }

    socket.data.companyId = companyId;
    next();
  } catch (error) {
    console.error("Socket authorization failed:", error);
    next(new Error("Socket authorization failed"));
  }
});

io.on("connection", (socket) => {
  const companyId = socket.data.companyId as string;

  socket.join(`company:${companyId}`);

  console.log(`Client connected to company room: ${companyId}`);

  socket.on("disconnect", () => {
    console.log(`Client disconnected: ${socket.id}`);
  });
});

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`StockRoom API listening on port ${port}`);
});