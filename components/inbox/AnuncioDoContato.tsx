"use client";

import { format } from "date-fns";

import { AnuncioCard, type AnuncioParaMostrar } from "@/components/inbox/AnuncioCard";
import { useHierarquiaDoAnuncio } from "@/hooks/contacts/useHierarquiaDoAnuncio";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

export type AnuncioDeOrigem = AnuncioParaMostrar & { ad_id: string | null; capturado_em: string | null };
export type AnuncioMaisRecente = AnuncioParaMostrar & { ad_id: string | null; recebido_em: string };

export function AnuncioDoContato({
  contactId,
  origem: source,
  recente: recent,
}: {
  contactId: string;
  origem: AnuncioDeOrigem | null;
  recente: AnuncioMaisRecente | null;
}) {
  const t = useT();
  const localeOfData = useLocaleDeData();
  const hierarchy = useHierarquiaDoAnuncio(contactId, Boolean(source?.ad_id));
  if (!source && !recent) return null;

  const when = (iso: string | null) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : format(d, "dd/MM/yyyy HH:mm", { locale: localeOfData });
  };
  const names = [
    [t("Campaign"), hierarchy.data?.campaign_name],
    [t("Ad set"), hierarchy.data?.adset_name],
    [t("Ad"), hierarchy.data?.ad_name],
  ].filter((pair): pair is [string, string] => typeof pair[1] === "string" && pair[1].trim() !== "");

  return (
    <section data-testid="inbox-anuncio">
      <h3 className="text-xs font-semibold text-text">
        {source ? t("Source ad") : t("Ad")}
      </h3>
      {source && (
        <div className="mt-2 space-y-1.5">
          <AnuncioCard anuncio={source} />
          {names.length > 0 && (
            <dl className="space-y-0.5 text-[11px]">
              {names.map(([label, value]) => (
                <div key={label} className="flex gap-1">
                  <dt className="shrink-0 text-muted-foreground">{label}:</dt>
                  <dd className="min-w-0 truncate">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {when(source.capturado_em) && (
            <p className="text-[11px] text-muted-foreground">
              {t("Clicked on {data}").replace("{data}", when(source.capturado_em)!)}
            </p>
          )}
        </div>
      )}
      {recent && (
        <div className="mt-3 space-y-1.5">
          {source && (
            <div className="text-[11px] font-medium text-muted-foreground">{t("Came back through another ad")}</div>
          )}
          <AnuncioCard anuncio={recent} />
          {when(recent.recebido_em) && (
            <p className="text-[11px] text-muted-foreground">
              {t("Clicked on {data}").replace("{data}", when(recent.recebido_em)!)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
