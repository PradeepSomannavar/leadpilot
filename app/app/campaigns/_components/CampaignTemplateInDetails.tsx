"use client";
/**
 * An official campaign's template details: which template, its category,
 * each variable's source and the preview. Read-only — changes belong in draft editing.
 */
import { TemplatePreview } from "@/components/channels/TemplatePreview";
import { useCampaignTemplates, type CampaignDetails } from "@/hooks/campaigns/useCampaigns";
import { useT } from "@/hooks/i18n/useT";

import { CATEGORY_LABEL, SOURCE_LABEL, choicePreview } from "./CampaignTemplate";

export function CampaignDetailTemplate({ campanha: campaign }: { campanha: CampaignDetails }) {
  const t = useT();
  const channelData = useCampaignTemplates(campaign.channel_session_id);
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
        {template?.category ? ` · ${t(CATEGORY_LABEL[template.category] ?? template.category)}` : ""}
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
                {f ? t(SOURCE_LABEL[f.kind]) : t("no source")}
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
      {template && <TemplatePreview previa={choicePreview(template, variables, t)} tom="neutro" />}
    </div>
  );
}
