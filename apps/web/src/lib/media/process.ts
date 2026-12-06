// No "server-only" marker: the seed script uses this too. sharp is a native
// module, so a browser bundle that imported it would fail to build anyway.
import sharp from "sharp";

// Makes a question image's two sizes, once, at upload (step 9):
//
//   low    480 px at most, WebP quality 50: ~20-40 KB. Every image of every
//          section comes with the lobby, so it has to be small.
//   high   1600 px at most, WebP quality 80: the sharp version, fetched during
//          the exam only when the network can afford it.
//
// The photo is turned upright first (phones store rotation in EXIF), then all
// metadata is dropped: EXIF can carry GPS location, camera, author.

export const MEDIA = {
  maxUploadBytes: 8 * 1024 * 1024,
  /** Refuse absurd pixel counts before decoding (a tiny file can claim to be huge). */
  maxInputPixels: 50_000_000,
  low: { maxSide: 480, quality: 50 },
  high: { maxSide: 1600, quality: 80 },
};

export type ImageVariants = { low: Uint8Array<ArrayBuffer>; high: Uint8Array<ArrayBuffer>; width: number; height: number };

export class NotAnImageError extends Error {}

async function render(input: Buffer, size: { maxSide: number; quality: number }) {
  const { data, info } = await sharp(input, { limitInputPixels: MEDIA.maxInputPixels, pages: 1 })
    .rotate()
    .resize({ width: size.maxSide, height: size.maxSide, fit: "inside", withoutEnlargement: true })
    .webp({ quality: size.quality })
    .toBuffer({ resolveWithObject: true });
  return { bytes: new Uint8Array(data), width: info.width, height: info.height };
}

export async function makeVariants(input: Buffer): Promise<ImageVariants> {
  try {
    await sharp(input, { limitInputPixels: MEDIA.maxInputPixels }).metadata();
  } catch {
    throw new NotAnImageError("That file isn't an image this app can read (use JPEG, PNG, WebP, GIF or AVIF).");
  }
  const [low, high] = await Promise.all([render(input, MEDIA.low), render(input, MEDIA.high)]);
  return { low: low.bytes, high: high.bytes, width: high.width, height: high.height };
}
