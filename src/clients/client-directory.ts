import type { ClientKey, ClientRecord } from "../config/rate-limit-config.js";

/** Looks up a client by the key from the URL. Async, so a database-backed directory can replace it. */
export interface ClientDirectory {
  find(key: string): Promise<ClientRecord | undefined>;
}

/**
 * The directory built from the config file's clients. A Map lookup, not an object property read, so
 * a key such as "constructor" finds nothing instead of an inherited Object.prototype member (design §3).
 *
 * @example
 * const directory = new InMemoryClientDirectory(parseRateLimitConfig(raw).clients);
 * await directory.find("globex"); // { key: "globex", tier: { name: "standard", ... } }
 */
export class InMemoryClientDirectory implements ClientDirectory {
  // Keyed by plain string: the URL's key is unbranded, and Map<ClientKey, V> is assignable to this view.
  readonly #clients: ReadonlyMap<string, ClientRecord>;

  constructor(clients: ReadonlyMap<ClientKey, ClientRecord>) {
    this.#clients = clients;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- the ClientDirectory contract is async; the in-memory directory has nothing to await
  async find(key: string): Promise<ClientRecord | undefined> {
    return this.#clients.get(key);
  }
}
