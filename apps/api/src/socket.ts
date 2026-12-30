import type { Server } from "socket.io";

let socketServer: Server | null = null;

export function setSocketServer(server: Server) {
  socketServer = server;
}

export function publishStockUpdate(
  companyId: string,
  itemId: string,
  locationId: string
) {
  socketServer?.to(`company:${companyId}`).emit("stock:updated", {
    companyId,
    itemId,
    locationId,
    updatedAt: new Date().toISOString()
  });
}