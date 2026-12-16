import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApiRouter } from "../../src/api/api-router.js";

/** The router alone, mounted where createApp mounts it (design §3.9), with the JSON body parser in front. */
function buildRoutedApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/:clientKey", createApiRouter());
  return app;
}

describe("createApiRouter", () => {
  it("greets the client by the key in its URL", async () => {
    const res = await request(buildRoutedApp()).get("/api/acme/hello");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: "Hello, acme!" });
  });

  it("echoes a POST body with 201", async () => {
    const res = await request(buildRoutedApp()).post("/api/globex/items").send({ name: "x" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: "x" });
  });

  it("echoes a PUT body with the item id from the URL", async () => {
    const res = await request(buildRoutedApp()).put("/api/globex/items/7").send({ name: "x" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: "7", name: "x" });
  });

  it("answers DELETE with 204 and no body", async () => {
    const res = await request(buildRoutedApp()).delete("/api/globex/items/7");

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
  });

  it("has no PATCH route, so PATCH gets 404 (the limiter in front still counts it, AC-6)", async () => {
    const res = await request(buildRoutedApp()).patch("/api/globex/items/7").send({ name: "x" });

    expect(res.status).toBe(404);
  });
});
