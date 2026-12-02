"use client";

import { useT } from "@/hooks/i18n/useT";
import { MapPin } from "@/lib/ui/icons";
import { textoDoEnderecoAproximado } from "@/lib/mapas/geocodificacao";
import { linkDoMapa, type Localizacao } from "@/lib/messaging/localizacao";

export function LocationCard({ localizacao: location }: { localizacao: Localizacao }) {
  const t = useT();
  const approximate = location.aproximado ? textoDoEnderecoAproximado(location.aproximado) : "";
  const detail =
    [location.nome, location.endereco].filter(Boolean).join(" — ") ||
    (approximate ? `${approximate} (${t("approx.")})` : "");
  return (
    <a
      href={linkDoMapa(location)}
      target="_blank"
      rel="noopener noreferrer"
      className="flex max-w-[260px] items-center gap-2 rounded-lg border border-current/20 bg-background/10 px-2 py-2 text-left transition-colors hover:bg-background/20"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-background/20">
        <MapPin size={24} weight="duotone" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" title={detail || undefined} data-testid="pino-detalhe">
          {detail || t("Shared location")}
        </span>
        <span className="block truncate text-xs underline opacity-80">{t("Open in map")}</span>
      </span>
    </a>
  );
}
