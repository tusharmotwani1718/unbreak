"use client";

import { useEffect, useRef, useState } from "react";
import { CloudOff, ImageIcon, Loader2 } from "lucide-react";
import type { MediaVariant, QuestionImage as Image } from "@unbreak/shared";
import { openMedia } from "@/lib/crypto/media-box";
import { getMedia } from "@/lib/local/media-store";
import { cn } from "@/lib/utils";

// A question's image, from the device (step 9): the best size on the device,
// decrypted in memory with the key from the section box. The space is
// reserved from the start (width/height known), so swapping low-res for
// high-res doesn't move the page.

type Props = {
  image: Image;
  /** Which of its files are on the device. */
  have: { low: boolean; high: boolean };
  offline: boolean;
  /** It scrolled into view: its files go first in the download queue. */
  onVisible: (mediaId: string) => void;
};

type Shown = { url: string; variant: MediaVariant };

export function QuestionImage({ image, have, offline, onVisible }: Props) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const best: MediaVariant | null = have.high ? "high" : have.low ? "low" : null;

  // Decrypt the best file on the device whenever a better one arrives.
  useEffect(() => {
    if (!best || shown?.variant === best || shown?.variant === "high") return;
    let cancelled = false;
    (async () => {
      const file = await getMedia(image.id, best);
      if (!file || cancelled) return;
      const bytes = await openMedia(image.key, image.id, best, file.data);
      if (cancelled) return;
      setShown({ url: URL.createObjectURL(new Blob([bytes], { type: "image/webp" })), variant: best });
    })().catch((error) => {
      console.error(`Couldn't open image ${image.id}:`, error);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [best, image.id, image.key, shown?.variant]);

  // Free each decrypted copy once it's replaced (after the new one is on screen) or unmounted.
  useEffect(() => {
    const url = shown?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [shown?.url]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) onVisible(image.id);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [image.id, onVisible]);

  const alt = image.alt || "Image for this question";
  return (
    <figure
      ref={ref}
      data-testid="question-image"
      data-quality={shown?.variant ?? "none"}
      className="relative w-full overflow-hidden rounded-lg border bg-muted/40"
      style={{ maxWidth: image.width, aspectRatio: `${image.width} / ${image.height}` }}
    >
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- a decrypted blob: URL, not something next/image can optimise
        <img src={shown.url} alt={alt} width={image.width} height={image.height} className="size-full object-contain" />
      ) : (
        <div role="img" aria-label={alt} className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
          {failed ? (
            <ImageIcon className="size-5" />
          ) : offline ? (
            <CloudOff className="size-5" />
          ) : (
            <Loader2 className="size-5 animate-spin" />
          )}
          <span>
            {failed
              ? "This image couldn't be opened."
              : offline
                ? "The image will load when you're back online."
                : "Loading image…"}
          </span>
        </div>
      )}
      {shown && (
        <span
          className={cn(
            "absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium",
            shown.variant === "high" ? "bg-primary text-primary-foreground" : "bg-background/80 text-muted-foreground",
          )}
          title={shown.variant === "high" ? "Full quality" : "Preview quality: the sharp version loads when the connection allows"}
        >
          {shown.variant === "high" ? "HD" : "Preview"}
        </span>
      )}
    </figure>
  );
}
