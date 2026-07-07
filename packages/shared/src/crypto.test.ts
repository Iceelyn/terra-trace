import { describe, expect, it } from 'vitest';
import { generateKeyPair, sha256Hex, signHashHex, verifyHashSignature } from './crypto.js';

describe('sha256Hex', () => {
  it('matches known vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('ed25519 sign/verify over payload hash', () => {
  it('round-trips and rejects wrong key, wrong message, corrupted signature', () => {
    const kp = generateKeyPair();
    const other = generateKeyPair();
    const hash = sha256Hex('payload bytes');
    const sig = signHashHex(hash, kp.privateKey);

    expect(verifyHashSignature(hash, sig, kp.publicKey)).toBe(true);
    expect(verifyHashSignature(hash, sig, other.publicKey)).toBe(false);
    expect(verifyHashSignature(sha256Hex('tampered'), sig, kp.publicKey)).toBe(false);

    const corrupted = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    expect(verifyHashSignature(hash, corrupted, kp.publicKey)).toBe(false);
    expect(verifyHashSignature(hash, 'zz', kp.publicKey)).toBe(false);
  });
});
