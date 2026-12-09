import { prisma } from "@stockroom/database";

const app = express();

app.use(express.json());

app.get("/api/v1/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

export default app;
