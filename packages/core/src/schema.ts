/**
 * Typed tool-argument schemas.
 *
 *   const params = t.object({ target: t.oneOf(names), urgency: t.int(1, 10) });
 *   type Args = Infer<typeof params>;   // { target: string; urgency: number }
 *
 * Each builder produces a plain JSON Schema (sent to the model as the function
 * signature) and carries the TypeScript type for handlers. `validate` checks
 * model output against the same JSON Schema subset. Zero dependencies.
 */

export type JsonSchema = {
  type?: string | string[];
  enum?: readonly unknown[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  maxLength?: number;
};

export interface S<T> {
  readonly json: JsonSchema;
  /** phantom field carrying the TS type; never set at runtime */
  readonly __type?: T;
}

export type Infer<X> = X extends S<infer T> ? T : never;

import type { Rng } from "./rng.ts";

const mk = <T>(json: JsonSchema): S<T> => ({ json });
const withDesc = (json: JsonSchema, desc?: string): JsonSchema => (desc ? { ...json, description: desc } : json);

type Shape = Record<string, S<unknown>>;
type OptionalKeys<P extends Shape, O extends keyof P> = { [K in O]?: Infer<P[K]> };
type RequiredKeys<P extends Shape, O extends keyof P> = { [K in Exclude<keyof P, O>]: Infer<P[K]> };

export const t = {
  str(opts: { max?: number; desc?: string } = {}): S<string> {
    return mk(withDesc({ type: "string", ...(opts.max ? { maxLength: opts.max } : {}) }, opts.desc));
  },
  int(min: number, max: number, desc?: string): S<number> {
    return mk(withDesc({ type: "integer", minimum: min, maximum: max }, desc));
  },
  bool(desc?: string): S<boolean> {
    return mk(withDesc({ type: "boolean" }, desc));
  },
  oneOf<const V extends string | number>(values: readonly V[], desc?: string): S<V> {
    const kinds = [...new Set(values.map((v) => (typeof v === "number" ? (Number.isInteger(v) ? "integer" : "number") : "string")))];
    return mk(withDesc({ type: kinds.length === 1 ? kinds[0] : kinds, enum: [...values] }, desc));
  },
  nullable<T>(inner: S<T>, desc?: string): S<T | null> {
    const json = { ...inner.json };
    const types = json.type === undefined ? [] : Array.isArray(json.type) ? json.type : [json.type];
    json.type = [...types, "null"];
    if (json.enum) json.enum = [...json.enum, null];
    return mk(withDesc(json, desc ?? inner.json.description));
  },
  array<T>(items: S<T>, opts: { min?: number; max?: number; unique?: boolean; desc?: string } = {}): S<T[]> {
    return mk(withDesc({
      type: "array", items: items.json,
      ...(opts.min !== undefined ? { minItems: opts.min } : {}),
      ...(opts.max !== undefined ? { maxItems: opts.max } : {}),
      ...(opts.unique ? { uniqueItems: true } : {}),
    }, opts.desc));
  },
  object<P extends Shape, O extends keyof P = never>(props: P, opts: { optional?: readonly O[]; desc?: string } = {}):
    S<RequiredKeys<P, NoInfer<O>> & OptionalKeys<P, NoInfer<O>>> {
    const optional = new Set<PropertyKey>(opts.optional ?? []);
    const properties: Record<string, JsonSchema> = {};
    for (const [k, v] of Object.entries(props)) properties[k] = v.json;
    return mk(withDesc({
      type: "object", properties,
      required: Object.keys(props).filter((k) => !optional.has(k)),
      additionalProperties: false,
    }, opts.desc));
  },
  /** An object whose keys are exactly `keys`, all with the same value schema. */
  record<T>(keys: readonly string[], value: S<T>, desc?: string): S<Record<string, T>> {
    const properties: Record<string, JsonSchema> = {};
    for (const k of keys) properties[k] = value.json;
    return mk(withDesc({ type: "object", properties, required: [...keys], additionalProperties: false }, desc));
  },
  empty(): S<Record<string, never>> {
    return mk({ type: "object", properties: {}, additionalProperties: false });
  },
};

const TYPE_CHECKS: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === "string",
  integer: (v) => typeof v === "number" && Number.isInteger(v),
  number: (v) => typeof v === "number" && Number.isFinite(v),
  boolean: (v) => typeof v === "boolean",
  array: (v) => Array.isArray(v),
  object: (v) => typeof v === "object" && v !== null && !Array.isArray(v),
  null: (v) => v === null,
};

const describe = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** Validate `value` against the schema subset. Returns human-readable problems ([] = valid). */
export function validate(value: unknown, schema: JsonSchema, path = "args"): string[] {
  const errors: string[] = [];
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((ty) => TYPE_CHECKS[ty]?.(value))) return [`${path} must be ${types.join(" or ")}, got ${describe(value)}`];
  }
  if (value === null) return errors;
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path} must be one of ${JSON.stringify(schema.enum)}, got ${JSON.stringify(value)}`);
  }
  if (typeof value === "string" && schema.maxLength !== undefined && value.length > schema.maxLength) {
    errors.push(`${path} is too long (${value.length} > ${schema.maxLength} chars)`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} must be <= ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path} needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} allows at most ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push(`${path} items must be distinct`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(item, schema.items!, `${path}[${i}]`)));
  }
  if (TYPE_CHECKS.object(value)) {
    const obj = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const key of schema.required ?? []) if (!Object.hasOwn(obj, key)) errors.push(`${path}.${key} is required`);
    for (const [key, item] of Object.entries(obj)) {
      if (Object.hasOwn(props, key)) errors.push(...validate(item, props[key], `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not an allowed field`);
      else if (typeof schema.additionalProperties === "object") errors.push(...validate(item, schema.additionalProperties, `${path}.${key}`));
    }
  }
  return errors;
}

const PROSE_KEYS = new Set(["speech", "say", "quote", "text", "thought", "intent", "lesson", "reason", "note"]);
const WORDS = ("night table card claim seer robber swap vote doubt story timeline quiet loud trust wolf village center " +
  "minion tanner pressure alibi contradiction hunch evidence bluff motive silence accusation defense answer question " +
  "pattern risk odds gut theory record dice bid face").split(" ");

/** A random value that satisfies the schema (used by mock providers and random baseline players). */
export function sampleValue(key: string, s: JsonSchema, rng: Rng): unknown {
  const types = Array.isArray(s.type) ? s.type : [s.type];
  if (s.enum) {
    const opts = s.enum.filter((v) => v !== null);
    return rng.pick(opts.length ? opts : s.enum);
  }
  if (types.includes("object")) {
    const out: Record<string, unknown> = {};
    const req = new Set(s.required ?? []);
    for (const [k, v] of Object.entries(s.properties ?? {})) if (req.has(k) || rng.next() < 0.6) out[k] = sampleValue(k, v, rng);
    return out;
  }
  if (types.includes("array")) {
    const items = s.items ?? {};
    const n = s.minItems ?? 1;
    if (items.enum && s.uniqueItems) return rng.sample(items.enum, n);
    return Array.from({ length: n }, () => sampleValue(key, items, rng));
  }
  if (types.includes("integer")) return rng.int(s.minimum ?? 0, s.maximum ?? 100);
  if (types.includes("boolean")) return rng.next() < 0.5;
  if (types.includes("string")) return PROSE_KEYS.has(key) ? `(mock ${key}) ${rng.sample(WORDS, 12).join(" ")}.` : `${key}-${rng.int(1, 99)}`;
  return null;
}
