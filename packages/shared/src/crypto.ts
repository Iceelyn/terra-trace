import * as ed from '@noble/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { sha512 } from '@noble/hashes/sha512';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

// @noble/ed25519 v2 requires a SHA-512 implementation to be wired in.
ed.etc.sha512Sync = (...m: Uint8Array[]) => sha512(ed.etc.concatBytes(...m));

export { bytesToHex, hexToBytes };

export function sha256Hex(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? utf8ToBytes(data) : data;
  return bytesToHex(sha256(bytes));
}

export interface KeyPair {
  /** 32-byte Ed25519 private key, hex */
  privateKey: string;
  /** 32-byte Ed25519 public key, hex */
  publicKey: string;
}

export function generateKeyPair(): KeyPair {
  const priv = ed.utils.randomPrivateKey();
  const pub = ed.getPublicKey(priv);
  return { privateKey: bytesToHex(priv), publicKey: bytesToHex(pub) };
}

/** Sign a 32-byte hash (hex). Returns a 64-byte signature as hex. */
export function signHashHex(payloadHashHex: string, privateKeyHex: string): string {
  const sig = ed.sign(hexToBytes(payloadHashHex), hexToBytes(privateKeyHex));
  return bytesToHex(sig);
}

/** Verify a signature over a 32-byte hash (all hex). Never throws. */
export function verifyHashSignature(
  payloadHashHex: string,
  signatureHex: string,
  publicKeyHex: string,
): boolean {
  try {
    return ed.verify(hexToBytes(signatureHex), hexToBytes(payloadHashHex), hexToBytes(publicKeyHex));
  } catch {
    return false;
  }
}
