import { deflateSync } from 'node:zlib';

/**
 * Tiny pure-JS PNG writer for seed "photo evidence" — deterministic textured
 * placeholders (no binary assets in git, no native image deps). The integrity
 * scheme only cares that stored bytes hash to what the custodian signed.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PhotoTheme = 'ore' | 'truck' | 'seal' | 'border';

const THEMES: Record<PhotoTheme, { base: [number, number, number]; accent: [number, number, number] }> = {
  ore: { base: [92, 68, 48], accent: [140, 108, 70] },
  truck: { base: [70, 78, 92], accent: [160, 60, 40] },
  seal: { base: [120, 40, 36], accent: [220, 200, 90] },
  border: { base: [66, 88, 76], accent: [180, 170, 150] },
};

export function generatePhotoPng(theme: PhotoTheme, seed: number, w = 240, h = 180): Buffer {
  const rnd = mulberry32(seed);
  const { base, accent } = THEMES[theme];
  const raw = Buffer.alloc(h * (1 + w * 3));
  // A few random "rock/feature" blobs over a vertical gradient + speckle noise.
  const blobs = Array.from({ length: 14 }, () => ({
    x: rnd() * w,
    y: rnd() * h,
    r: 8 + rnd() * 32,
    k: rnd(),
  }));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const grad = y / h;
      let r = base[0] * (0.7 + 0.5 * grad);
      let g = base[1] * (0.7 + 0.5 * grad);
      let b = base[2] * (0.7 + 0.5 * grad);
      for (const bl of blobs) {
        const d2 = (x - bl.x) ** 2 + (y - bl.y) ** 2;
        if (d2 < bl.r * bl.r) {
          const f = (1 - d2 / (bl.r * bl.r)) * (bl.k - 0.5) * 1.4;
          r += (accent[0] - r) * Math.abs(f);
          g += (accent[1] - g) * Math.abs(f);
          b += (accent[2] - b) * Math.abs(f);
        }
      }
      const n = (rnd() - 0.5) * 34;
      const off = row + 1 + x * 3;
      raw[off] = Math.max(0, Math.min(255, r + n));
      raw[off + 1] = Math.max(0, Math.min(255, g + n));
      raw[off + 2] = Math.max(0, Math.min(255, b + n));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
