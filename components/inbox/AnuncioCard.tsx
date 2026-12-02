"use client";

import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { ArrowSquareOut, Megaphone } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export interface AnuncioParaMostrar {
  titulo: string | null;
  texto: string | null;
  url?: string | null;
  miniatura?: string | null;
}

export function AnuncioCard({
  anuncio: ad,
  compacto: compact = false,
  className,
}: {
  anuncio: AnuncioParaMostrar;
  compacto?: boolean;
  className?: string;
}) {
  const t = useT();
  const [withoutImage, setWithoutImage] = useState(false);
  const thumbnail = !withoutImage ? ad.miniatura : null;

  return (
    <div
      data-testid="anuncio-card"
      className={cn("flex gap-2 rounded-md border border-current/15 bg-current/5 p-2 text-xs", className)}
    >
      {thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element -- imagem externa e efêmera da Meta; o otimizador do Next não ajuda e exigiria liberar o domínio
        <img
          src={thumbnail}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setWithoutImage(true)}
          className={cn("shrink-0 rounded-sm object-cover", compact ? "h-10 w-10" : "h-14 w-14")}
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            "flex shrink-0 items-center justify-center rounded-sm bg-current/10",
            compact ? "h-10 w-10" : "h-14 w-14",
          )}
        >
          <Megaphone size={compact ? 16 : 20} weight="duotone" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="text-[10px] font-medium uppercase tracking-wide opacity-70">
          {t("Meta ad")}
        </div>
        {ad.titulo && <div className="truncate font-semibold">{ad.titulo}</div>}
        {ad.texto && (
          <p className={cn("wrap-anywhere whitespace-pre-line opacity-80", compact ? "line-clamp-2" : "line-clamp-4")}>
            {ad.texto}
          </p>
        )}
        {ad.url && (
          <a
            href={ad.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
          >
            {t("View ad")}
            <ArrowSquareOut size={11} aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
