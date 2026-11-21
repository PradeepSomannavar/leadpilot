"use client";

import { useT } from "@/hooks/i18n/useT";
import { MapPin } from "@/lib/ui/icons";
import { textoDoEnderecoAproximado } from "@/lib/mapas/geocodificacao";
import { linkDoMapa, type Localizacao } from "@/lib/messaging/localizacao";

/**
 * Pino compartilhado pelo cliente. Toque abre o ponto no mapa (no celular, o
 * app de mapas) — é o que quem monta a entrega precisa, e o texto cru com as …
 */
export function LocationCard({ localizacao }: { localizacao: Localizacao }) {
  const t = useT();
  const aproximado = localizacao.aproximado ? textoDoEnderecoAproximado(localizacao.aproximado) : "";
  const detalhe =
    [localizacao.nome, localizacao.endereco].filter(Boolean).join(" — ") ||
    (aproximado ? `${aproximado} (${t("approx.")})` : "");
  return (
    <a
      href={linkDoMapa(localizacao)}
      target="_blank"
      rel="noopener noreferrer"
      className="flex max-w-[260px] items-center gap-2 rounded-lg border border-current/20 bg-background/10 px-2 py-2 text-left transition-colors hover:bg-background/20"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-background/20">
        <MapPin size={24} weight="duotone" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" title={detalhe || undefined} data-testid="pino-detalhe">
          {detalhe || t("Shared location")}
        </span>
        <span className="block truncate text-xs underline opacity-80">{t("Open in map")}</span>
      </span>
    </a>
  );
}
