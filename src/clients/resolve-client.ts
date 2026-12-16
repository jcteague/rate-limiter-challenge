import type { RequestHandler } from "express";
import type { ParsedQs } from "qs";
import { describeValue } from "../config/config-validators.js";
import type { ClientRecord } from "../config/rate-limit-config.js";
import { logEvent } from "../logging/log-events.js";
import type { ClientDirectory } from "./client-directory.js";

export interface ClientKeyParams {
  readonly clientKey: string;
}

/**
 * Typed res.locals for every handler mounted after the resolver. A type alias, not an interface,
 * because Express's LocalsObj generic needs a string index signature, which only aliases get implicitly.
 * Typed through the generic rather than a global Express.Locals augmentation, which would make
 * `client` collapse to `any` (design §3.6).
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Express's LocalsObj needs the implicit index signature only type aliases get
export type ClientLocals = { client?: ClientRecord };

export interface ResolveClientOptions {
  readonly directory: ClientDirectory;
}

/**
 * Middleware that turns the URL's client key into a ClientRecord in res.locals.client. An unknown
 * key ends the request with 403 and a client.unknown_key log line, before anything is counted
 * (spec 001, "Errors and failure modes").
 *
 * @example
 * app.use("/api/:clientKey", resolveClient({ directory }), rateLimit(...), apiRouter);
 */
export function resolveClient(
  options: ResolveClientOptions,
): RequestHandler<ClientKeyParams, unknown, unknown, ParsedQs, ClientLocals> {
  const { directory } = options;
  return async (req, res, next) => {
    const { clientKey } = req.params;
    const client = await directory.find(clientKey);
    if (client === undefined) {
      logEvent(req.log, { event: "client.unknown_key", clientKey });
      res
        .status(403)
        .json({ error: "Forbidden", message: `unknown client key ${JSON.stringify(clientKey)}` });
      return;
    }
    res.locals.client = client;
    next();
  };
}

/**
 * The client resolveClient stored. Throws when the resolver didn't run, so a wiring bug becomes a 500
 * and not a silent pass-through with no limit applied.
 *
 * @example
 * const client = getResolvedClient(res); // inside rateLimit, mounted after resolveClient
 */
export function getResolvedClient(res: { readonly locals: ClientLocals }): ClientRecord {
  const { client } = res.locals;
  if (client === undefined) {
    throw new Error(
      `rate limiter requires resolveClient to run first; res.locals.client is ${describeValue(client)}`,
    );
  }
  return client;
}
