"use client";
/** Create a campaign (PRD §8). */
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useCriarCampanha,
  useModelosDaCampanha,
  usePreviaDaAudiencia,
} from "@/hooks/campanhas/useCampanhas";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { useAgentesPublicados, useEtapas, useFunis } from "@/hooks/campanhas/useDestinoDaCampanha";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";

import {
  ModeloDaCampanha,
  variaveisIncompletas,
  type EscolhaDoModelo,
} from "../_components/ModeloDaCampanha";
import {
  VelocidadeDaCampanha,
  variaveisParaOBroadcast,
  variaveisQueImpedemOBroadcast,
  type Velocidade,
} from "../_components/VelocidadeDaCampanha";

export function NovaCampanha({ emailLigado: emailEnabled = false }: { emailLigado?: boolean }) {
  const t = useT();
  const router = useRouter();
  const channels = useChannelSessions();
  const create = useCriarCampanha();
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
  const [interval, campaignSetInterval] = useState("");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [dailyCap, setDailyCap] = useState("");
  const [hourlyCap, setHourlyCap] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [pipeline, setPipeline] = useState("");
  const [stage, setStage] = useState("");
  const [agent, setAgent] = useState("");
  const [audiencePipeline, setAudiencePipeline] = useState("");
  const [audienceStage, setAudienceStage] = useState("");
  const [template, setTemplate] = useState<EscolhaDoModelo | null>(null);
  const [speed, setSpeed] = useState<Velocidade>("gradual");
  /**
   * Email channel (#3441). When enabled, the campaign has no number: the sender is the
   * organization's Resend account and the address belongs to each contact.
   */
  const [isEmailChannel, setIsEmailChannel] = useState(false);
  const [subject, setSubject] = useState("");

  // What the selected number accepts: free text (QR) or an approved template
  // (official).
  const channelData = useModelosDaCampanha(isEmailChannel ? "" : channel);
  const isOfficial = !isEmailChannel && channelData.data?.modo === "template";
  // Fast and broadcast modes require an official number: switching to a QR number resets
  // to gradual. Broadcast is available only when the number's provider supports it.
  const numberBroadcast = isOfficial && channelData.data?.transmissao === true;
  const effectiveSpeed: Velocidade = !isOfficial
    ? "gradual"
    : speed === "transmissao" && !numberBroadcast
      ? "rapida"
      : speed;
  const inBroadcastMode = effectiveSpeed === "transmissao";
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
  const broadcastVariables = variaveisParaOBroadcast(selectedTemplate, template?.variables);
  const broadcastBlocked = inBroadcastMode && variaveisQueImpedemOBroadcast(broadcastVariables).length > 0;

  const pipelines = useFunis();
  const stages = useEtapas(pipeline || null);
  const audienceStages = useEtapas(audiencePipeline || null);
  const agents = useAgentesPublicados();

  const filter = useMemo(
    () => ({
      com_alguma_tag: list(withAnyTag),
      sem_tags: list(withoutTags),
      sem_interacao_ha_dias: withoutInteraction ? Number(withoutInteraction) : null,
      funis: audiencePipeline ? [audiencePipeline] : [],
      etapas: audienceStage ? [audienceStage] : [],
      limite: Number(limit) || 100,
    }),
    [withAnyTag, withoutTags, withoutInteraction, audiencePipeline, audienceStage, limit],
  );

  const hasCriteria =
    filter.com_alguma_tag.length > 0 ||
    filter.sem_tags.length > 0 ||
    filter.funis.length > 0 ||
    filter.etapas.length > 0 ||
    filter.sem_interacao_ha_dias !== null;

  const canSave =
    campaignName.trim() !== "" &&
    (isEmailChannel ? subject.trim() !== "" && text.trim() !== "" : channel !== "") &&
    (isOfficial ? templateReady : text.trim() !== "") &&
    !broadcastBlocked &&
    hasCriteria &&
    (legalBasis !== "legitimate_interest" || liaRef.trim() !== "");

  async function save() {
    const created = await create.mutateAsync({
      name: campaignName.trim(),
      // Without a number, the channel is email: omit `channel_session_id` (the
      // schema rejects a number together with `canal:
      ...(isEmailChannel
        ? {
            canal: "email" as const,
            message_mode: "email" as const,
            email_subject: subject.trim(),
            message_body: text.trim(),
            channel_session_ids: [],
          }
        : {
            channel_session_id: channel,
            ...(isOfficial && template
              ? {
                  message_mode: "template" as const,
                  provider_template_name: template.name,
                  provider_template_language: template.language,
                  provider_template_variables: template.variables,
                }
              : { message_body: text.trim() }),
            channel_session_ids: isOfficial ? [] : extras,
          }),
      base_legal: legalBasis,
      lia_ref: liaRef.trim() || null,
      audience_filter: filter,
  // The interval does not apply in fast mode (the burst has its own spacing); in
  // broadcast mode the screen does not offer the campaign maximums:
      intervalo_segundos: interval && effectiveSpeed === "gradual" ? Number(interval) : null,
      velocidade: effectiveSpeed,
      janela_inicio_hora: windowStart ? Number(windowStart) : null,
      janela_fim_hora: windowEnd ? Number(windowEnd) : null,
      teto_diario: dailyCap && !inBroadcastMode ? Number(dailyCap) : null,
      teto_horario: hourlyCap && !inBroadcastMode ? Number(hourlyCap) : null,
      pipeline_id: pipeline || null,
      stage_id: stage || null,
      agent_id: agent || null,
    });
    router.push(`/app/campaigns/${created.id}`);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("New campaign")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("This creates a draft. Nothing is sent before you prepare the list and start.")}
        </p>
      </header>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Information")}</h2>
        <div className="space-y-2">
          <Label htmlFor="nome">{t("Campaign name")}</Label>
          <Input
            id="nome"
            value={campaignName}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("E.g.: Reactivation of inactive clients")}
          />
        </div>
          {/* Doc 305 (A): channel choice exists only with the
            `campanha_por_email` module enabled. When disabled, the campaign uses WhatsApp and the
            server rejects email campaigns (`campanha_email_desligada`). */}
        {emailEnabled && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("How the campaign reaches people")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="canal-da-campanha"
              checked={!isEmailChannel}
              onChange={() => setIsEmailChannel(false)}
            />
            {t("WhatsApp (connected number)")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="canal-da-campanha"
              checked={isEmailChannel}
              onChange={() => setIsEmailChannel(true)}
            />
            {t("Email")}
          </label>
          {isEmailChannel && (
            <p className="text-sm text-muted-foreground">
              {t(
                "The email goes out through the organization's Resend account: without it connected, the campaign is rejected with the reason.",
              )}
            </p>
          )}
        </fieldset>
        )}

        {!isEmailChannel && (
        <div className="space-y-2">
          <Label htmlFor="canal">{t("Send via the number")}</Label>
          <select
            id="canal"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
                      // Each number has its own templates: the one chosen for another is invalid here.
              setTemplate(null);
            }}
          >
            <option value="">{t("Choose a number")}</option>
            {(channels.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {channelLabel(c, t)}
              </option>
            ))}
          </select>
          {channels.data?.length === 0 && (
            <p className="text-sm text-warning-fg">
              {t("No number connected. Connect one in Connections before creating the campaign.")}
            </p>
          )}
        </div>
        )}

        {isOfficial && (channels.data ?? []).length > 1 && (
          <p className="text-sm text-muted-foreground">
            {t(
              "A campaign with an approved template goes out from a single number: each number has its own templates on the platform.",
            )}
          </p>
        )}
        {!isEmailChannel && !isOfficial && (channels.data ?? []).length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("Also speak through these numbers")}</legend>
            <p className="text-sm text-muted-foreground">
              {t(
                "The campaign rotates between the marked numbers, choosing for each send the one with the most room left in the daily cap. Whoever already talks to you through one of them receives it from that same one, so it doesn't arrive from an unknown number.",
              )}
            </p>
            {(channels.data ?? [])
              .filter((c) => c.id !== channel)
              .map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={extras.includes(c.id)}
                    onChange={(e) =>
                      setExtras((current) =>
                        e.target.checked ? [...current, c.id] : current.filter((id) => id !== c.id),
                      )
                    }
                  />
                  {channelLabel(c, t)}
                </label>
              ))}
            {extras.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {t(
                  "Note: the CAMPAIGN's interval and caps add up across all numbers. For the rotation to increase volume, leave the campaign's pace blank and each number uses its own.",
                )}
              </p>
            )}
          </fieldset>
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Legal basis for the send")}</legend>
          <p className="text-sm text-muted-foreground">
            {t(
              "Whoever receives it can ask why, and the answer needs to exist before it's sent.",
            )}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="consent"
              checked={legalBasis === "consent"}
              onChange={() => setLegalBasis("consent")}
            />
            {t("Consent — these people asked to receive")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="legitimate_interest"
              checked={legalBasis === "legitimate_interest"}
              onChange={() => setLegalBasis("legitimate_interest")}
            />
            {t("Legitimate interest — with assessment (LIA) on record")}
          </label>
          {legalBasis === "legitimate_interest" && (
            <div className="space-y-2">
              <Label htmlFor="lia">{t("Assessment reference (LIA)")}</Label>
              <Input
                id="lia"
                value={liaRef}
                onChange={(e) => setLiaRef(e.target.value)}
                placeholder={t("E.g.: LIA-2026-01")}
              />
            </div>
          )}
        </fieldset>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Audience")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Choose at least one criterion — no one reviews an unfiltered list before hitting send.",
          )}
        </p>
        {isEmailChannel && (
          <p className="text-sm text-muted-foreground">
            {t(
              "Only contacts with an email receive this campaign; those without one are left out and appear in the count.",
            )}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="com-tags">{t("With any of these tags")}</Label>
            <Input
              id="com-tags"
              value={withAnyTag}
              onChange={(e) => setWithAnyTag(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sem-tags">{t("Without any of these tags")}</Label>
            <Input
              id="sem-tags"
              value={withoutTags}
              onChange={(e) => setWithoutTags(e.target.value)}
              placeholder={t("separate with a comma")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="silencio">{t("Hasn't talked to us in (days)")}</Label>
            <Input
              id="silencio"
              type="number"
              min={1}
              value={withoutInteraction}
              onChange={(e) => setWithoutInteraction(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-funil">{t("With a deal in the pipeline")}</Label>
            <select
              id="pub-funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={audiencePipeline}
              onChange={(e) => {
                setAudiencePipeline(e.target.value);
                setAudienceStage("");
              }}
            >
              <option value="">{t("Any")}</option>
              {(pipelines.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-etapa">{t("In the stage")}</Label>
            <select
              id="pub-etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={audienceStage}
              onChange={(e) => setAudienceStage(e.target.value)}
              disabled={!audiencePipeline}
            >
              <option value="">{t("Any stage")}</option>
              {(audienceStages.data ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="limite">{t("Maximum contacts in this campaign")}</Label>
            <Input
              id="limite"
              type="number"
              min={1}
              max={5000}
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
                ...(isEmailChannel ? { canal: "email" as const } : {}),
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
        </div>
        {preview.data && preview.data.excluidos > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {Object.entries(preview.data.motivos).map(([reason, count]) => (
              <li key={reason}>
                {count} — {t(preview.data!.legenda[reason] ?? reason)}
              </li>
            ))}
          </ul>
        )}
        {preview.data?.truncado && (
          <p className="text-sm text-amber-600">
            {t(
              "The selection hit this preview's 20,000-deal cap — the list may be incomplete. Narrow the filter to see the whole set.",
            )}
          </p>
        )}
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Message")}</h2>
        {isEmailChannel && (
          <div className="space-y-2">
            <Label htmlFor="assunto">{t("Email subject")}</Label>
            <Input
              id="assunto"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={150}
              placeholder={t("Write the email subject: it's what the customer sees before opening.")}
            />
            <p className="text-sm text-muted-foreground">
              {t("Up to 150 characters: the email client cuts off the rest.")}
            </p>
          </div>
        )}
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
              rows={isEmailChannel ? 12 : 6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                isEmailChannel
                  ? t("Write the email body.")
                  : t("Write the way you'd talk to a single person.")
              }
              aria-label={isEmailChannel ? t("Email body (plain text)") : t("Message text")}
            />
            <PreviaComValores texto={text} fonte="campanha" />
            <div className="space-y-1 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <p>{t("You can use:")}</p>
                <SeletorDeVariavel
                  fonte="campanha"
                  onInserir={(token) => setText((current) => `${current}${token}`)}
                />
              </div>
              <p>{t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}</p>
              <p>
                {t(
                  "Whoever is missing the data the message uses is left out, with the reason shown in the list — a message with a gap doesn't go out.",
                )}
              </p>
            </div>
          </>
        )}
      </Card>

          {/* Email does not open a conversation: it creates nothing in the pipeline. */}
      {!isEmailChannel && (
      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Whoever replies")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank keeps everything as it is today: the card is created in the number's pipeline, and whoever handles it is the agent published on it.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="funil">{t("Becomes a card in the pipeline")}</Label>
            <select
              id="funil"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={pipeline}
              onChange={(e) => {
                setPipeline(e.target.value);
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
            <Label htmlFor="etapa">{t("In the stage")}</Label>
            <select
              id="etapa"
              className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
              disabled={!pipeline}
            >
              <option value="">{t("Pipeline's first stage")}</option>
              {(stages.data ?? [])
                .filter((e) => !e.is_won && !e.is_lost)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="agente">{t("Who handles the reply")}</Label>
          <select
            id="agente"
            className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
          >
            <option value="">{t("Agent published on the number (default)")}</option>
            {(agents.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <p className="text-sm text-muted-foreground">
            {t(
              "This only applies to conversations that start from this campaign: whoever was already talking to you stays with whoever was handling them. Whoever reaches out needs to be able to say where the contact came from — that answer has to be in the chosen agent's material.",
            )}
          </p>
        </div>
      </Card>
      )}

        {/* Pacing belongs to the number (24h window, per-connection cap): email has no
          number, and sending is the next slice — do not promise a control
          that email dispatch does not yet obey. */}
      {!isEmailChannel && (
      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("This campaign's pace")}</h2>
        {channel && (
          <VelocidadeDaCampanha
            valor={effectiveSpeed}
            onChange={setSpeed}
            ehOficial={isOfficial}
            transmissao={numberBroadcast ? { variaveis: broadcastVariables } : null}
          />
        )}
        <p className="text-sm text-muted-foreground">
          {t(
            "Blank uses the number's pace (Connections › Send protection). Whatever you set here can only make it slower.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {effectiveSpeed === "gradual" && (
            <div className="space-y-2">
              <Label htmlFor="intervalo">{t("Minimum interval between messages (seconds)")}</Label>
              <Input
                id="intervalo"
                type="number"
                min={1}
                value={interval}
                onChange={(e) => campaignSetInterval(e.target.value)}
              />
            </div>
          )}
          {!inBroadcastMode && (
            <div className="space-y-2">
              <Label htmlFor="teto">{t("Maximum per day")}</Label>
              <Input
                id="teto"
                type="number"
                min={1}
                value={dailyCap}
                onChange={(e) => setDailyCap(e.target.value)}
              />
            </div>
          )}
          {!inBroadcastMode && (
            <div className="space-y-2">
              <Label htmlFor="teto-hora">{t("Maximum per hour")}</Label>
              <Input
                id="teto-hora"
                type="number"
                min={1}
                value={hourlyCap}
                onChange={(e) => setHourlyCap(e.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="janela-inicio">{t("Send only starting at (time)")}</Label>
            <Input
              id="janela-inicio"
              type="number"
              min={0}
              max={23}
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="janela-fim">{t("Stop sending at (time)")}</Label>
            <Input
              id="janela-fim"
              type="number"
              min={1}
              max={24}
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
            />
          </div>
        </div>
      </Card>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => router.push("/app/campaigns")}>
          {t("Cancel")}
        </Button>
        <Button disabled={!canSave || create.isPending} onClick={() => void save()}>
          {create.isPending ? t("Saving…") : t("Save draft")}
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
