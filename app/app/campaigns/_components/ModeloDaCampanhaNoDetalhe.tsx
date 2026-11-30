"use client";
/**
 * An official campaign's template details: which template, its category,
 * each variable's source and the preview. Read-only — changes belong in draft editing.
 */
import { PreviaDoModelo } from "@/components/channels/PreviaDoModelo";
import { useModelosDaCampanha, type CampanhaDetalhada } from "@/hooks/campanhas/useCampanhas";
import { useT } from "@/hooks/i18n/useT";

import { ROTULO_DA_CATEGORIA, ROTULO_DA_ORIGEM, previaDaEscolha } from "./ModeloDaCampanha";

export function ModeloDaCampanhaNoDetalhe({ campanha: campaign }: { campanha: CampanhaDetalhada }) {
  const t = useT();
  const channelData = useModelosDaCampanha(campaign.channel_session_id);
  const campaignName = campaign.provider_template_name ?? "";
  const language = campaign.provider_template_language ?? "";
  const variables = campaign.provider_template_variables ?? {};
  const template =
    channelData.data?.modelos.find((m) => m.name === campaignName && m.language === language) ?? null;

  if (!campaignName) {
    return <p className="text-sm text-muted-foreground">{t("No template chosen yet.")}</p>;
  }

  return (
    <div className="space-y-2" data-testid="modelo-no-detalhe">
      <p className="text-sm">
        {t("Approved template")}: <strong>{campaignName}</strong> ({language})
        {template?.category ? ` · ${t(ROTULO_DA_CATEGORIA[template.category] ?? template.category)}` : ""}
      </p>
      {template && !template.aprovado && (
        <p className="text-sm text-warning-fg">
          {t("This template isn't approved on the platform right now")} ({template.status}).
        </p>
      )}
      {template && template.variaveis.length > 0 && (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {template.variaveis.map((v) => {
            const f = variables[v.chave];
            return (
              <li key={v.chave}>
                <span className="font-mono text-xs">{v.rotulo}</span> —{" "}
                {f ? t(ROTULO_DA_ORIGEM[f.kind]) : t("no source")}
                {f?.kind === "fixed"
                  ? `: ${f.value}`
                  : f?.kind === "lead_custom"
                    ? `: ${f.key}`
                    : ""}
              </li>
            );
          })}
        </ul>
      )}
      {template && <PreviaDoModelo previa={previaDaEscolha(template, variables, t)} tom="neutro" />}
    </div>
  );
}
