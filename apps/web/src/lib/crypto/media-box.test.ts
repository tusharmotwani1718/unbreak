import { describe, expect, test } from "bun:test";
import { newMediaKey, openMedia, sealMedia } from "./media-box";

const bytes = () => crypto.getRandomValues(new Uint8Array(5000));

describe("media box", () => {
  test("round trip", async () => {
    const key = newMediaKey();
    const image = bytes();
    const sealed = await sealMedia(key, "m1", "low", image);
    expect(sealed.byteLength).toBe(12 + image.byteLength + 16); // IV + data + GCM tag
    const opened = await openMedia(key, "m1", "low", sealed.buffer);
    expect(new Uint8Array(opened)).toEqual(image);
  });

  test("same image, fresh IV every time", async () => {
    const key = newMediaKey();
    const image = bytes();
    const a = await sealMedia(key, "m1", "high", image);
    const b = await sealMedia(key, "m1", "high", image);
    expect(a).not.toEqual(b);
  });

  test("wrong key fails", async () => {
    const sealed = await sealMedia(newMediaKey(), "m1", "low", bytes());
    await expect(openMedia(newMediaKey(), "m1", "low", sealed.buffer)).rejects.toThrow();
  });

  test("a modified file fails", async () => {
    const key = newMediaKey();
    const sealed = await sealMedia(key, "m1", "low", bytes());
    sealed[100] ^= 1;
    await expect(openMedia(key, "m1", "low", sealed.buffer)).rejects.toThrow();
  });

  test("can't pass one image's file off as another, or low as high", async () => {
    const key = newMediaKey();
    const sealed = await sealMedia(key, "m1", "low", bytes());
    await expect(openMedia(key, "m2", "low", sealed.buffer)).rejects.toThrow();
    await expect(openMedia(key, "m1", "high", sealed.buffer)).rejects.toThrow();
  });

  test("a truncated file fails", async () => {
    await expect(openMedia(newMediaKey(), "m1", "low", new ArrayBuffer(8))).rejects.toThrow();
  });
});
