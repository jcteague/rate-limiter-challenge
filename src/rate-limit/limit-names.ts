/** The limits every tier defines. A write counts toward both; a read only toward "all" (spec 001, decision 5). */
export const LIMIT_NAMES = ["all", "write"] as const;

export type LimitName = (typeof LIMIT_NAMES)[number];
