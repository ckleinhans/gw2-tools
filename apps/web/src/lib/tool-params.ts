import { z } from "zod";

/**
 * Search-param parsing for tool pages. Pages are forgiving (invalid
 * values fall back to defaults via `.catch`, matching the items
 * page); the internal API routes validate strictly instead.
 */

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function singleParams(
  raw: RawSearchParams,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      // Last value wins: filter forms emit a hidden "false" before each
      // checkbox so default-true toggles can be switched off.
      Array.isArray(value) ? value[value.length - 1] : value,
    ]),
  );
}

export const pageParam = z.coerce.number().int().min(1).max(1000).catch(1);

export const queryParam = z.string().trim().max(100).catch("");

/** Checkbox param: present-and-"true" only. Default is page-specific. */
export function boolParam(defaultValue: boolean) {
  return z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .catch(defaultValue)
    .default(defaultValue);
}

export function optionalIntParam(min: number, max: number) {
  return z.coerce
    .number()
    .int()
    .min(min)
    .max(max)
    .optional()
    .catch(undefined);
}

export function optionalNumberParam(min: number, max: number) {
  return z.coerce.number().min(min).max(max).optional().catch(undefined);
}

export const PAGE_SIZE = 50;
