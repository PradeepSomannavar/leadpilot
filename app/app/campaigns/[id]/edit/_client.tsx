"use client";
/** Edit the draft (Spec 12 §6). */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useCampanha,
  useEditarCampanha,
  useModelosDaCampanha,
  usePreviaDaAudiencia,
} from "@/hooks/campanhas/useCampanhas";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { useAgentesPublicados, useEtapas, useFunis } from "@/hooks/campanhas/useDestinoDaCampanha";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";

import {
  ModeloDaCampanha,
  variaveisIncompletas,
  type EscolhaDoModelo,
} from "../../_components/ModeloDaCampanha";

export function EditarCampanha({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const campaign = useCampanha(id);
  const channels = useChannelSessions();
  const save = useEditarCampanha(id);
  const preview = usePreviaDaAudiencia();

  const [campaignName, setName] = useState("");
  const [channel, setChannel] = useState("");
  const [legalBasis, setLegalBasis] = useState<"consent" | "legitimate_interest">("consent");
  const [liaRef, setLiaRef] = useState("");
  const [withAnyTag, setWithAnyTag] = useState("");
  const [withoutTags, setWithoutTags] = useState("");
  const [withoutInteraction, setWithoutInteraction] = useState("");
  const [limit, setLimit] = useState("100");
  const [text, setText] = useState("");
  const [pipeline, setPipeline] = useState("");
  const [stage, setStage] = useState("");
  const [agent, setAgent] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [template, setTemplate] = useState<EscolhaDoModelo | null>(null);

  const pipelines = useFunis();
  const stages = useEtapas(pipeline || null);
  const agents = useAgentesPublicados();

  // Load only once: afterward, the person's input takes precedence. Without
  // this lock, the detail's `refetchInterval` would erase the ongoing edit.
  useEffect(() => {
    const c = campaign.data;
    if (!c || loaded) return;
    const f = (c.audience_filter ?? {}) as Record<string, unknown>;
    setName(c.name);
    setChannel(c.channel_session_id);
    setLegalBasis(c.base_legal === "legitimate_interest" ? "legitimate_interest" : "consent");
    setLiaRef(c.lia_ref ?? "");
    setWithAnyTag(merge(f.com_alguma_tag));
    setWithoutTags(merge(f.sem_tags));
    setWithoutInteraction(f.sem_interacao_ha_dias == null ? "" : String(f.sem_interacao_ha_dias));
    setLimit(f.limite == null ? "100" : String(f.limite));
    setText(c.message_body ?? "");
    setTemplate(
      c.provider_template_name && c.provider_template_language
        ? {
            name: c.provider_template_name,
            language: c.provider_template_language,
            variables: c.provider_template_variables ?? {},
          }
        : null,
    );
    setPipeline(c.pipeline_id ?? "");
    setStage(c.stage_id ?? "");
    setAgent(c.agent_id ?? "");
    setLoaded(true);
  }, [campaign.data, loaded]);

  const filter = useMemo(
    () => ({
      com_alguma_tag: list(withAnyTag),
      sem_tags: list(withoutTags),
      sem_interacao_ha_dias: withoutInteraction ? Number(withoutInteraction) : null,
      limite: Number(limit) || 100,
    }),
    [withAnyTag, withoutTags, withoutInteraction, limit],
  );

  const hasCriteria =
    filter.com_alguma_tag.length > 0 ||
    filter.sem_tags.length > 0 ||
    filter.sem_interacao_ha_dias !== null;

  // What the selected number accepts: free text (QR) or an approved template (official).
  // Before loading returns: a hook cannot be conditional.
  const channelData = useModelosDaCampanha(channel);

  if (campaign.isLoading || !loaded) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const c = campaign.data;
  if (!c) {
    return (
      <div className="p-6">
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Could not load the campaign.")}</p>
        </Card>
      </div>
    );
  }

  if (c.status !== "draft") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Edit campaign")}</h1>
        <Card className="space-y-3 p-4">
          <p className="text-sm">
            {t(
              "This campaign has already been prepared: each person on the list has the text they'll receive saved. To change the text or the audience, turn the campaign back into a draft — this discards the built list.",
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("You adjust the pace right on the campaign's own screen, without discarding anything.")}
          </p>
          <Button variant="outline" onClick={() => router.push(`/app/campaigns/${id}`)}>
            {t("Back to the campaign")}
          </Button>
        </Card>
      </div>
    );
  }

  const isOfficial = channelData.data?.modo === "template";
  const channelProvider = (channels.data ?? []).find((c) => c.id === channel)?.provider ?? null;
  const selectedTemplate =
    template && channelData.data
      ? (channelData.data.modelos.find(
          (m) => m.name === template.name && m.language === template.language,
        ) ?? null)
      : null;
  const templateReady =
    template !== null &&
    selectedTemplate !== null &&
    variaveisIncompletas(selectedTemplate, template.variables).length === 0;

  const canSave =
    campaignName.trim() !== "" &&
    channel !== "" &&
    (isOfficial ? templateReady : text.trim() !== "") &&
    hasCriteria &&
    (legalBasis !== "legitimate_interest" || liaRef.trim() !== "");

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Edit campaign")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("While it's a draft, everything can change. Once prepared, only the pace can.")}
        </p>
      </header>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Information")}</h2>
        <div className="space-y-2">
          <Label htmlFor="e-nome">{t("Campaign name")}</Label>
          <Input id="e-nome" value={campaignName} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="e-canal">{t("Send via the number")}</Label>
          <select
            id="e-canal"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
                    // Each number has its own templates: the one chosen for another is invalid here.
              setTemplate(null);
            }}
          >
            {(channels.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {channelLabel(s, t)}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Legal basis for the send")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="e-base-legal"
              checked={legalBasis === "consent"}
              onChange={() => setLegalBasis("consent")}
            />
            {t("Consent — these people asked to receive")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="e-base-legal"
              checked={legalBasis === "legitimate_interest"}
              onChange={() => setLegalBasis("legitimate_interest")}
            />
            {t("Legitimate interest — with assessment (LIA) on record")}
          </label>
          {legalBasis === "legitimate_interest" && (
            <div className="space-y-2">
              <Label htmlFor="e-lia">{t("Assessment reference (LIA)")}</Label>
              <Input id="e-lia" value={liaRef} onChange={(e) => setLiaRef(e.target.value)} />
            </div>
          )}
        </fieldset>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Audience")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="e-com-tags">{t("With any of these tags")}</Label>
            <Input
              id="e-com-tags"
              value={withAnyTag}
              onChange={(e) => setWithAnyTag(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-sem-tags">{t("Without any of these tags")}</Label>
            <Input
              id="e-sem-tags"
              value={withoutTags}
              onChange={(e) => setWithoutTags(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-silencio">{t("Hasn't talked to us in (days)")}</Label>
            <Input
              id="e-silencio"
              type="number"
              min={1}
              value={withoutInteraction}
              onChange={(e) => setWithoutInteraction(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-limite">{t("Maximum contacts in this campaign")}</Label>
            <Input
              id="e-limite"
              type="number"
              min={1}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={!hasCriteria || preview.isPending}
            onClick={() =>
              preview.mutate({
                audience_filter: filter,
                message_body: isOfficial ? "" : text,
                campaign_id: id,
                ...(isOfficial && template
                  ? {
                      modelo: {
                        channel_session_id: channel,
                        name: template.name,
                        language: template.language,
                        variables: template.variables,
                      },
                    }
                  : {}),
              })
            }
          >
            {preview.isPending ? t("Counting…") : t("See how many people")}
          </Button>
          {preview.data && (
            <p className="text-sm">
              <strong>{preview.data.elegiveis}</strong> {t("can receive")}
              {preview.data.excluidos > 0 ? ` · ${preview.data.excluidos} ${t("are left out")}` : ""}
            </p>
          )}
          {preview.data?.truncado && (
            <p className="text-sm text-amber-600">
              {t(
                "The selection hit this preview's 20,000-deal cap — the list may be incomplete. Narrow the filter to see the whole set.",
              )}
            </p>
          )}
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Whoever replies")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank keeps everything as it is today: the card is created in the number's pipeline, and whoever handles it is the agent published on it.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="e-funil">{t("Becomes a card in the pipeline")}</Label>
            <select
              id="e-funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={pipeline}
              onChange={(ev) => {
                setPipeline(ev.target.value);
                setStage("");
              }}
            >
              <option value="">{t("Number's pipeline (default)")}</option>
              {(pipelines.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="e-etapa">{t("In the stage")}</Label>
            <select
              id="e-etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={stage}
              onChange={(ev) => setStage(ev.target.value)}
              disabled={!pipeline}
            >
              <option value="">{t("Pipeline's first stage")}</option>
              {(stages.data ?? [])
                .filter((x) => !x.is_won && !x.is_lost)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="e-agente">{t("Who handles the reply")}</Label>
          <select
            id="e-agente"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={agent}
            onChange={(ev) => setAgent(ev.target.value)}
          >
            <option value="">{t("Agent published on the number (default)")}</option>
            {(agents.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Message")}</h2>
        {isOfficial ? (
          <ModeloDaCampanha
            channelSessionId={channel}
            provider={channelProvider}
            valor={template}
            onChange={setTemplate}
          />
        ) : (
          <>
            <Textarea
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={t("Message text")}
            />
            <PreviaComValores texto={text} fonte="campanha" />
            <SeletorDeVariavel
              fonte="campanha"
              onInserir={(token) => setText((current) => `${current}${token}`)}
            />
            <p className="text-sm text-muted-foreground">{t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}</p>
          </>
        )}
      </Card>

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => router.push(`/app/campaigns/${id}`)}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!canSave || save.isPending}
          onClick={async () => {
            await save.mutateAsync({
              name: campaignName.trim(),
              channel_session_id: channel,
              ...(isOfficial && template
                ? {
                    message_mode: "template",
                    provider_template_name: template.name,
                    provider_template_language: template.language,
                    provider_template_variables: template.variables,
                  }
                : { message_body: text.trim() }),
              base_legal: legalBasis,
              lia_ref: liaRef.trim() || null,
              audience_filter: filter,
              pipeline_id: pipeline || null,
              stage_id: stage || null,
              agent_id: agent || null,
            });
            router.push(`/app/campaigns/${id}`);
          }}
        >
          {save.isPending ? t("Saving…") : t("Save changes")}
        </Button>
      </div>
    </div>
  );
}

function list(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function merge(value: unknown): string {
  return Array.isArray(value) ? value.filter((v) => typeof v === "string").join(", ") : "";
}
