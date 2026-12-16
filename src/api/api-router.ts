import { Router } from "express";
import type { ClientKeyParams } from "../clients/resolve-client.js";

interface ItemParams extends ClientKeyParams {
  readonly id: string;
}

/**
 * The API's stub routes, mounted under /api/:clientKey behind the resolver and the limiter. They
 * persist nothing: they exist so the limiter has reads and writes to work on (spec 001, "HTTP").
 * PATCH has no route, so it gets a 404, but only after the limiter has counted it as a write (AC-6).
 *
 * @example
 * app.use("/api/:clientKey", resolveClient(...), rateLimit(...), createApiRouter());
 */
export function createApiRouter(): Router {
  // mergeParams, so the handlers see the :clientKey of the path the router is mounted on.
  const router = Router({ mergeParams: true });

  router.get<"/hello", ClientKeyParams>("/hello", (req, res) => {
    res.json({ message: `Hello, ${req.params.clientKey}!` });
  });
  router.post("/items", (req, res) => {
    res.status(201).json(req.body);
  });
  router.put<"/items/:id", ItemParams>("/items/:id", (req, res) => {
    // Object.assign is { id, ...body } for a body TypeScript only knows as unknown.
    res.json(Object.assign({ id: req.params.id }, req.body));
  });
  router.delete("/items/:id", (_req, res) => {
    res.status(204).end();
  });

  return router;
}
