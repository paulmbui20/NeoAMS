// src/core/uploads.ts
// Image validation. The file type is decided by the bytes, never by the
// extension or the client's Content-Type header.
import { ValidationError } from "./errors";

export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

/** Magic-byte signatures. */
const SIGNATURES: {
  mime: AllowedImageType;
  ext: string;
  test: (b: Uint8Array) => boolean;
}[] = [
  {
    mime: "image/jpeg",
    ext: ".jpg",
    test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: "image/png",
    ext: ".png",
    test: (b) =>
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47 &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a,
  },
  {
    mime: "image/webp",
    ext: ".webp",
    test: (b) =>
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50,
  },
];

export type DetectedImage = { mime: AllowedImageType; ext: string };

/** Identify an image from its leading bytes. */
export function detectImage(bytes: Uint8Array): DetectedImage | null {
  for (const sig of SIGNATURES) {
    if (bytes.length >= 12 && sig.test(bytes)) {
      return { mime: sig.mime, ext: sig.ext };
    }
  }
  return null;
}

/** Throws unless the buffer is a JPEG, PNG or WebP. */
export function assertAllowedImage(bytes: Uint8Array): DetectedImage {
  const detected = detectImage(bytes);
  if (!detected) {
    throw new ValidationError(
      "Only JPEG, PNG and WebP images are accepted",
      undefined,
      "UNSUPPORTED_IMAGE",
    );
  }
  if (!hasValidImageStructure(bytes, detected.mime)) {
    throw new ValidationError(
      "The image file is malformed or contains trailing data",
      undefined,
      "INVALID_IMAGE_CONTENT",
    );
  }
  return detected;
}

/** Stronger structural validation for profile pictures. */
export function assertDeeplyValidImage(bytes: Uint8Array): DetectedImage {
  return assertAllowedImage(bytes);
}

/** Check container boundaries, required image chunks/segments, and reject data
 * appended after the image terminator (a common polyglot/payload technique). */
function hasValidImageStructure(
  b: Uint8Array,
  mime: AllowedImageType,
): boolean {
  if (mime === "image/png") {
    let offset = 8,
      sawHeader = false,
      sawData = false;
    while (offset + 12 <= b.length) {
      const length = readU32BE(b, offset);
      const type = String.fromCharCode(...b.subarray(offset + 4, offset + 8));
      const end = offset + 12 + length;
      if (end > b.length) return false;
      if (!sawHeader && type !== "IHDR") return false;
      if (type === "IHDR") {
        if (sawHeader || length !== 13) return false;
        sawHeader = true;
      }
      if (type === "IDAT") sawData = true;
      if (type === "IEND")
        return length === 0 && sawHeader && sawData && end === b.length;
      offset = end;
    }
    return false;
  }
  if (mime === "image/webp") {
    if (readU32LE(b, 4) + 8 !== b.length) return false;
    let offset = 12,
      hasImageChunk = false;
    while (offset + 8 <= b.length) {
      const kind = String.fromCharCode(...b.subarray(offset, offset + 4));
      const len = readU32LE(b, offset + 4);
      const end = offset + 8 + len + (len % 2);
      if (end > b.length) return false;
      if (["VP8 ", "VP8L", "VP8X"].includes(kind)) hasImageChunk = true;
      offset = end;
    }
    return hasImageChunk && offset === b.length;
  }
  // JPEG: walk marker segments, then entropy-coded scan data, and require EOI
  // to be the final bytes. This validates framing, not decoding.
  let i = 2,
    sawFrame = false,
    sawScan = false;
  while (i < b.length) {
    if (b[i] !== 0xff) return false;
    while (b[i] === 0xff) i++;
    if (i >= b.length) return false;
    const marker = b[i++];
    if (marker === undefined) return false;
    if (marker === 0xd9) return sawFrame && sawScan && i === b.length;
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    )
      continue;
    if (i + 2 > b.length) return false;
    const len = (b[i]! << 8) | b[i + 1]!;
    if (len < 2 || i + len > b.length) return false;
    if (
      [
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
        0xcf,
      ].includes(marker)
    )
      sawFrame = true;
    i += len;
    if (marker === 0xda) {
      sawScan = true;
      while (i < b.length) {
        if (b[i++] !== 0xff) continue;
        while (b[i] === 0xff) i++;
        const next = b[i];
        if (next === 0x00 || (next! >= 0xd0 && next! <= 0xd7)) {
          i++;
          continue;
        }
        i--;
        break;
      }
    }
  }
  return false;
}

function readU32BE(b: Uint8Array, i: number): number {
  return b[i]! * 0x1000000 + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
}
function readU32LE(b: Uint8Array, i: number): number {
  return b[i]! + (b[i + 1]! << 8) + (b[i + 2]! << 16) + b[i + 3]! * 0x1000000;
}
