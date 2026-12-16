/**
 * Test oracle for the "got <value>" part of config error messages: the value as it appears in JSON,
 * and "undefined" for a missing field. Tests use it instead of describeValue, the implementation they check.
 */
export function jsonText(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value);
}
