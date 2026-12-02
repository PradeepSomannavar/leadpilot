"use client";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import { ImageIcon } from "@/lib/ui/icons";

export function MediaUnavailable({
  kind,
  detalhe: detail,
  className,
}: {
  kind?: string;
  detalhe?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1 rounded-lg bg-background/40 text-muted-foreground",
        detail ? "px-3 py-2 text-center" : null,
        className || (detail ? "min-h-24 w-56" : "h-24 w-56"),
      )}
    >
      <ImageIcon size={20} weight="duotone" aria-hidden />
      <span className="text-xs">{detail ?? t("Media unavailable")}</span>
      {!detail && kind && <span className="sr-only">{t(kind)}</span>}
    </div>
  );
}
