import "./config.js";
import app from "./app.js";
import "./queues/client-import.worker.js";
const port = Number(process.env.PORT ?? 3000);

app.listen(port, "0.0.0.0", () => {
  console.log(`StockRoom API listening on http://127.0.0.1:${port}`);
});
