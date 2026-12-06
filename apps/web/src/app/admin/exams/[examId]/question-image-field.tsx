"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { QuestionImage } from "@unbreak/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// A question's image (step 9): add, replace or remove. The server makes the
// low and high sizes, strips photo metadata and encrypts both files.

export function QuestionImageField({ questionId, image }: { questionId: string; image?: QuestionImage }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState("");
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const url = `/api/admin/questions/${questionId}/image`;

  async function upload(file: File) {
    const form = new FormData();
    form.set("file", file);
    form.set("alt", alt);
    setBusy("upload");
    try {
      const response = await fetch(url, { method: "POST", body: form });
      const reply = (await response.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!reply?.ok) {
        toast.error(reply?.error ?? "Couldn't upload the image.");
        return;
      }
      toast.success(image ? "Image replaced" : "Image added");
      setAlt("");
      router.refresh();
    } catch {
      toast.error("Couldn't upload the image (no connection?).");
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove() {
    if (!confirm("Remove this question's image?")) return;
    setBusy("remove");
    try {
      const response = await fetch(url, { method: "DELETE" });
      if (!response.ok) toast.error("Couldn't remove the image.");
      else {
        toast.success("Image removed");
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {image && (
        <figure className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- decrypted on the server for the admin */}
          <img
            src={`/api/admin/media/${image.id}?variant=high`}
            alt={image.alt || "Question image"}
            width={image.width}
            height={image.height}
            className="h-auto max-h-48 w-auto max-w-full self-start rounded-md border"
          />
          <figcaption className="text-xs text-muted-foreground">
            {image.width}×{image.height}
            {image.alt ? ` · “${image.alt}”` : " · no description"}
          </figcaption>
        </figure>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={alt}
          onChange={(e) => setAlt(e.target.value)}
          placeholder={image ? "Description for the new image" : "Image description (for screen readers)"}
          aria-label="Image description"
          className="h-8 max-w-xs text-sm"
          maxLength={500}
        />
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          className="hidden"
          aria-label="Image file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
          {busy === "upload" ? <Loader2 className="animate-spin" /> : <ImagePlus />}
          {image ? "Replace image" : "Add image"}
        </Button>
        {image && (
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={remove}>
            {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Remove image
          </Button>
        )}
      </div>
    </div>
  );
}
