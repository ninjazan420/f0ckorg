import sharp from "sharp";

/**
 * 64-bit difference hash (dHash).
 *
 * The image is reduced to a 9x8 greyscale grid; each pixel is compared with
 * its right neighbour, giving 64 bits. Visually similar images produce hashes
 * with a small Hamming distance, which is what duplicate detection uses.
 */

export const HASH_WIDTH = 9;
export const HASH_HEIGHT = 8;

export function dHashFromGrayPixels(pixels: Uint8Array): string {
  if (pixels.length < HASH_WIDTH * HASH_HEIGHT) {
    throw new Error("dHash: not enough pixels");
  }
  let bits = "";
  for (let y = 0; y < HASH_HEIGHT; y++) {
    const row = y * HASH_WIDTH;
    for (let x = 0; x < HASH_WIDTH - 1; x++) {
      bits += pixels[row + x] > pixels[row + x + 1] ? "1" : "0";
    }
  }
  let hex = "";
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/** Hashes the first frame of any image sharp can decode (also video posters). */
export async function computeDHash(input: Buffer): Promise<string> {
  const { data } = await sharp(input, { animated: false })
    .greyscale()
    .resize(HASH_WIDTH, HASH_HEIGHT, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return dHashFromGrayPixels(new Uint8Array(data));
}

/** Four 16-bit bands (4 hex chars each) for indexed candidate lookup. */
export function hashBands(hash: string): string[] {
  if (!/^[0-9a-f]{16}$/i.test(hash)) return [];
  const normalized = hash.toLowerCase();
  return [0, 4, 8, 12].map((offset) => normalized.slice(offset, offset + 4));
}

/** Hamming distance between two 64-bit hex hashes; Infinity on mismatch. */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    const left = parseInt(a[i], 16);
    const right = parseInt(b[i], 16);
    if (Number.isNaN(left) || Number.isNaN(right)) {
      return Number.POSITIVE_INFINITY;
    }
    let xor = left ^ right;
    while (xor) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

export function isNearDuplicate(
  a: string,
  b: string,
  threshold = 8,
): boolean {
  return hammingDistance(a, b) <= threshold;
}
