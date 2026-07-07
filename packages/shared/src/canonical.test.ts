import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical.js';

describe('canonicalJson', () => {
  it('sorts object keys recursively and strips whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: 'x' } })).toBe('{"a":{"c":"x","d":[2,1]},"b":1}');
  });

  it('omits undefined properties, keeps null', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it('is stable regardless of key insertion order', () => {
    const a = { x: 1, y: [{ q: 1, p: 2 }] };
    const b: Record<string, unknown> = {};
    b['y'] = [{ p: 2, q: 1 }];
    b['x'] = 1;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it('normalizes -0 and rejects non-finite numbers', () => {
    expect(canonicalJson({ a: -0 })).toBe('{"a":0}');
    expect(() => canonicalJson({ a: NaN })).toThrow();
    expect(() => canonicalJson({ a: Infinity })).toThrow();
  });

  it('rejects circular references, class instances, and undefined array elements', () => {
    const circ: Record<string, unknown> = {};
    circ['self'] = circ;
    expect(() => canonicalJson(circ)).toThrow(/circular/);
    expect(() => canonicalJson(new Date())).toThrow(/plain objects/);
    expect(() => canonicalJson([1, undefined])).toThrow(/undefined array/);
  });

  it('escapes strings per JSON rules', () => {
    expect(canonicalJson({ a: 'x"\n\x07' })).toBe('{"a":"x\\"\\n\\u0007"}');
  });
});
