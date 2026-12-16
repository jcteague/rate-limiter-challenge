import { readFileSync } from "node:fs";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const configPath = process.env.RATE_LIMIT_CONFIG ?? "config/rate-limits.json";
const config: unknown = JSON.parse(readFileSync(configPath, "utf8"));

createApp({ config }).listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
