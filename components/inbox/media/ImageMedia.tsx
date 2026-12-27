"use client";
import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { MediaUnavailable } from "./MediaUnavailable";
import { DownloadSimple } from "@/lib/ui/icons";

import { mediaDownloadSrc, mediaSrc } from "./media-utils";

interface Props {
  messageId: string;
  alt: string;
  src?: string;
}

export function ImageMedia({ messageId, alt, src: source }: Props) {
  const t = useT();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const src = source ?? mediaSrc(messageId);
  const downloadLocal = source ? null : mediaDownloadSrc(messageId);

  const close = () => {
    setOpen(false);
    setExpanded(false);
  };

  if (state === "error")
    return (
      <div className="w-64 max-w-full aspect-[4/3]">
        <MediaUnavailable kind="Image" className="h-full w-full" />
      </div>
    );

  return (
    <>
      <div className="relative w-64 max-w-full">
      <button
        type="button"
        aria-label={t("Zoom image")}
        onClick={() => setOpen(true)}
        disabled={state !== "ready"}
        aria-disabled={state !== "ready"}
        className={cn(
          "relative block w-64 max-w-full aspect-[4/3] overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-ring",
          state === "ready" ? "cursor-zoom-in" : "cursor-not-allowed opacity-50",
        )}
      >
        {state === "loading" && <Skeleton className="absolute inset-0 h-full w-full" />}
        <img src={src} alt={alt} loading="lazy" onLoad={() => setState("ready")} onError={() => setState("error")} className="h-full w-full object-cover" />
      </button>
      {downloadLocal && state === "ready" && (
        <a
          href={downloadLocal}
          download
          aria-label={t("Download image")}
          title={t("Download image")}
          className="absolute bottom-1.5 right-1.5 flex items-center justify-center rounded-full bg-black/55 p-1.5 text-white transition-opacity hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          <DownloadSimple size={16} aria-hidden />
        </a>
      )}
      </div>
      <Dialog open={open} onOpenChange={(openLocal) => (openLocal ? setOpen(true) : close())}>
        <DialogContent className="max-w-4xl border-none bg-transparent p-0 shadow-none">
          <DialogTitle className="sr-only">{alt}</DialogTitle>
          <div className="max-h-[85vh] overflow-auto rounded-lg">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? t("Shrink image") : t("Zoom image")}
              className={cn(
                "block w-full rounded-lg focus-visible:outline-2 focus-visible:outline-ring",
                expanded ? "cursor-zoom-out" : "cursor-zoom-in",
              )}
            >
              <img
                src={src}
                alt={alt}
                style={{ transform: expanded ? "scale(2)" : undefined, transformOrigin: expanded ? "top left" : undefined }}
                className="max-h-[85vh] w-full rounded-lg object-contain transition-transform duration-200 motion-reduce:transition-none"
              />
            </button>
          </div>
          {downloadLocal && (
            <a
              href={downloadLocal}
              download
              className="mx-auto mt-2 flex w-fit items-center gap-2 rounded-md bg-background px-4 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            >
              <DownloadSimple size={16} aria-hidden />
              {t("Download")}
            </a>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
