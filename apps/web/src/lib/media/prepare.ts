// Relative imports: the seed script (outside the app) uses this too.
import { newMediaKey, sealMedia } from "../crypto/media-box";
import { makeVariants } from "./process";

/**
 * Everything a new question image needs before it's stored: a new id and
 * key, both sizes made and each encrypted (step 9).
 */
export async function prepareImage(file: Buffer) {
  const variants = await makeVariants(file);
  const id = crypto.randomUUID();
  const key = newMediaKey();
  return {
    id,
    key,
    width: variants.width,
    height: variants.height,
    sealed: {
      low: await sealMedia(key, id, "low", variants.low),
      high: await sealMedia(key, id, "high", variants.high),
    },
  };
}
