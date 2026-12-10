"use client";
import { useEffect, useMemo, useState } from "react";
import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FileText, X } from "@/lib/ui/icons";
import { formatBytes } from "@/components/inbox/media/media-utils";
import { attachmentSupportsCaption } from "@/components/inbox/media/attachment-legenda";

interface Props {
  files: File[];
  legendaInicial?: string | null;
  notaInterna?: boolean;
  sending: boolean;
  onCancel: () => void;
  onSend: (caption: string) => void;
  onRemove?: (index: number, caption: string) => void;
}

export function AttachmentPreviewDialog({
  files,
  legendaInicial: captionInitial = null,
  notaInterna: noteInternal = false,
  sending,
  onCancel,
  onSend,
  onRemove,
}: Props) {
  const t = useT();
  const [caption, setCaption] = useState(captionInitial ?? "");
  const [base, setBase] = useState({ files, legendaInicial: captionInitial });
  if (base.files !== files || base.legendaInicial !== captionInitial) {
    setBase({ files, legendaInicial: captionInitial });
    setCaption(captionInitial ?? "");
  }

  const items = useMemo(
    () =>
      files.map((file) => ({
        file,
        url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null,
      })),
    [files],
  );
  useEffect(
    () => () => {
      for (const item of items) if (item.url) URL.revokeObjectURL(item.url);
    },
    [items],
  );

  const cover = items.at(0);
  if (!cover) return null;
  const others = items.slice(1);
  const isImage = cover.file.type.startsWith("image/");
  const isVideo = cover.file.type.startsWith("video/");
  const carriesCaption = noteInternal || files.some(attachmentSupportsCaption);
  const send = () => onSend(carriesCaption ? caption.trim() : "");

  const remove = (indexLocal: number) =>
    onRemove && (
      <button
        type="button"
        onClick={() => onRemove(indexLocal, caption.trim())}
        disabled={sending}
        aria-label={t("Remove image")}
        className="absolute -right-1.5 -top-1.5 rounded-full border border-border bg-background p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        <X size={12} weight="bold" aria-hidden />
      </button>
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Send attachment")}</DialogTitle>
        </DialogHeader>
        <div className="relative flex items-center justify-center rounded-lg bg-muted/40 p-3">
          {remove(0)}
          {isImage && cover.url && (
            <img src={cover.url} alt={cover.file.name} className="max-h-64 rounded-md object-contain" />
          )}
          {isVideo && cover.url && <video src={cover.url} controls className="max-h-64 rounded-md" />}
          {!isImage && !isVideo && (
            <div className="flex items-center gap-3 py-4">
              <FileText size={28} weight="duotone" className="text-primary" aria-hidden />
              <div className="text-sm">
                <p className="font-medium">{cover.file.name}</p>
                <p className="text-xs text-muted-foreground">{formatBytes(cover.file.size)}</p>
              </div>
            </div>
          )}
        </div>
        {others.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {others.map((item, i) => (
              <li key={`${item.file.name}-${i}`} className="relative">
                {item.file.type.startsWith("image/") && item.url ? (
                  <img
                    src={item.url}
                    alt={item.file.name}
                    className="size-14 rounded-md border border-border object-cover"
                  />
                ) : (
                  <div className="flex size-14 items-center justify-center rounded-md border border-border bg-muted/40">
                    <FileText size={18} weight="duotone" className="text-muted-foreground" aria-hidden />
                  </div>
                )}
                {remove(i + 1)}
              </li>
            ))}
          </ul>
        )}
        {carriesCaption && (
          <Input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder={t("Caption (optional)")}
            aria-label={t("Caption")}
            onKeyDown={(e) => e.key === "Enter" && !sending && send()}
          />
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={sending}>
            {t("Cancel")}
          </Button>
          <Button onClick={send} disabled={sending}>
            {t("Send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
