/**
 * Canonical JSON serialization (RFC 8785-style, restricted profile).
 *
 * Every party — capturing device, server, verifier, downstream consumer — must
 * produce byte-identical serializations of the same logical value, or hashes and
 * signatures will not reproduce. Rules:
 *  - object keys sorted lexicographically (code-unit order), recursively
 *  - no insignificant whitespace
 *  - arrays keep their order
 *  - `undefined` object properties are OMITTED (mirrors JSON.stringify)
 *  - `undefined`/functions as array elements or root are rejected
 *  - non-finite numbers rejected; -0 normalized to 0
 *  - only plain objects, arrays, strings, finite numbers, booleans, null
 */
export function canonicalJson(value: unknown): string {
  return serialize(value, new Set());
}

function serialize(value: unknown, seen: Set<object>): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number': {
      if (!Number.isFinite(value)) {
        throw new TypeError('canonicalJson: non-finite number');
      }
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    }
    case 'object':
      break;
    default:
      throw new TypeError(`canonicalJson: unsupported type ${typeof value}`);
  }
  const obj = value as object;
  if (seen.has(obj)) throw new TypeError('canonicalJson: circular reference');
  seen.add(obj);
  try {
    if (Array.isArray(obj)) {
      const parts = obj.map((el) => {
        if (el === undefined) throw new TypeError('canonicalJson: undefined array element');
        return serialize(el, seen);
      });
      return `[${parts.join(',')}]`;
    }
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError('canonicalJson: only plain objects are supported');
    }
    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${serialize(record[k], seen)}`);
    return `{${parts.join(',')}}`;
  } finally {
    seen.delete(obj);
  }
}
