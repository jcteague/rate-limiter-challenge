declare const brandTag: unique symbol;

/**
 * Nominal wrapper: `Brand<string, "ClientKey">` is a string that only the config parser creates,
 * so a tier name can't be passed where a client key is expected.
 */
export type Brand<T, Name extends string> = T & { readonly [brandTag]: Name };
