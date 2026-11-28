"use client";

import { useT } from "@/hooks/i18n/useT";

import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useUpdateTriggerConfig } from "@/hooks/followup/useFollowupFlow";
import { etapasPorFunil, nomeDaEtapa, useEtapasDeGatilho } from "@/hooks/followup/useEtapasDeGatilho";
import {
  DEFAULT_THRESHOLD_MINUTES as DEFAULT_RETORNO_MINUTES,
  UNIDADES_DE_LIMIAR,
  limiarDaTela,
  limiarValido,
  minutosDoLimiar,
  type UnidadeDeLimiar,
} from "@/lib/followup/gap-de-retorno";
import { MAX_PAUSA_DE_REENTRADA_MINUTES } from "@/lib/followup/pausa-de-reentrada";
import { normalizarTag } from "@/lib/contacts/tag-normalizada";

/** `trigger_config` control for the pointer (Task 8.5) — how the flow starts. */
type TriggerKind =
  | "appointment_no_show"
  | "manual"
  | "silence"
  | "stage_change"
  | "case_opened"
  | "webhook"
  | "inbound_after_silence"
  | "lead_created";

interface TriggerFormState {
  kind: TriggerKind;
  thresholdMinutes: number;
  thresholdValor: number;
  thresholdUnidade: UnidadeDeLimiar;
  segments: string;
  /** Re-entry pause for the silence trigger, in HOURS in the UI; the wire stores minutes. */
  reentryPauseHours: number;
  /** How many times the flow can restart for the same contact; 0 = unlimited. */
  maxEnrollments: number;
  /** Requires the team to have replied to the customer's latest message. */
  exigeResposta: boolean;
  /** Silence limit, in minutes; 0 = unlimited. */
  maxSilenceMinutes: number;
  /** The pause starts from this flow's latest SEND (not the customer's latest message). */
  pauseFromLastSend: boolean;
  stageId: string;
  cancelOnReply: boolean;
  /**
   * #3974 — "when the customer replies, move the card to stage X." Empty =
   * do not move. Only available for the STAGE trigger, which knows which card armed it.
   */
  moveToStageId: string;
  eventTypeIds: string[];
  /**
   * #4587 — the "Lead created" trigger filter: the pipeline the card must be
   * created in and the tag it must have. Empty = any.
   */
  pipelineId: string;
  tagDoNegocio: string;
}

const DEFAULT_THRESHOLD_MINUTES = 60;
const MIN_THRESHOLD_MINUTES = 5;
const MAX_PAUSE_HOURS = MAX_PAUSA_DE_REENTRADA_MINUTES / 60;
/** The same upper bound as the contract's minimum (7 days). */
const MAX_SILENCE_MINUTES = 10_080;

/** The "do not move" option in the #3974 stage selector. */
const DO_NOT_MOVE = "nao_mover";

/**
 * The "any pipeline" option in the card trigger filter (#4587). Radix does not
 * accept an item with an empty value;
 */
const ANY_PIPELINE = "qualquer_funil";

const KIND_LABEL: Record<TriggerKind, string> = {
  appointment_no_show:"No-show confirmed by the team",
  manual: "Manual",
  silence: "Silence",
  stage_change: "Pipeline stage",
  // "Agent asked for help," not "Help request": in a list beside
  // "Manual," "Silence," and "Pipeline stage," the subjectless label does not say …
  case_opened: "Agent asked for help",
  webhook: "Automation (Webhooks)",
  inbound_after_silence: "Client came back",
  lead_created: "Lead created",
};

function parseTriggerConfig(raw: Record<string, unknown>): TriggerFormState {
  // ⚠️ RECOGNIZING IS NOT THE SAME AS ACCEPTING. This function downgraded ANY
  // unknown kind to "manual" — then the form saved `{kind:"manual"}` …
  const kind: TriggerKind =
    raw.kind === "appointment_no_show"
      ? "appointment_no_show"
      : raw.kind === "silence"
        ? "silence"
        : raw.kind === "inbound_after_silence"
          ? "inbound_after_silence"
          : raw.kind === "stage_change"
            ? "stage_change"
            : raw.kind === "case_opened"
              ? "case_opened"
              : raw.kind === "webhook"
                ? "webhook"
                : raw.kind === "lead_created"
                  ? "lead_created"
                  : "manual";
  const params =
    (raw.params as {
      threshold_minutes?: number;
      segments?: string[];
      stage_id?: string;
      pipeline_id?: string;
      tag?: string;
      event_type_ids?: string[];
      reentry_pause_minutes?: number;
      max_silence_minutes?: number;
      reentry_pause_basis?: string;
      max_enrollments_por_contato?: number;
      exige_resposta_da_equipe?: boolean;
    } | undefined) ?? {};
  const returnMinutes =
    kind === "inbound_after_silence" && typeof params.threshold_minutes === "number"
      ? params.threshold_minutes
      : DEFAULT_RETORNO_MINUTES;
  const screen = limiarDaTela(returnMinutes);
  return {
    kind,
    eventTypeIds: Array.isArray(params.event_type_ids) ? params.event_type_ids : [],
    thresholdMinutes:
      kind === "silence" && typeof params.threshold_minutes === "number"
        ? params.threshold_minutes
        : DEFAULT_THRESHOLD_MINUTES,
    thresholdValor: screen.valor,
    thresholdUnidade: screen.unidade,
    segments:
      (kind === "silence" || kind === "inbound_after_silence") && Array.isArray(params.segments)
        ? params.segments.join(", ")
        : "",
    reentryPauseHours:
      kind === "silence" && typeof params.reentry_pause_minutes === "number" ? params.reentry_pause_minutes / 60 : 0,
    maxSilenceMinutes:
      kind === "silence" && typeof params.max_silence_minutes === "number" ? params.max_silence_minutes : 0,
    pauseFromLastSend: kind === "silence" && params.reentry_pause_basis === "ultimo_envio",
    maxEnrollments:
      kind === "silence" && typeof params.max_enrollments_por_contato === "number"
        ? params.max_enrollments_por_contato
        : 0,
    exigeResposta: kind === "silence" && params.exige_resposta_da_equipe === true,
    stageId: kind === "stage_change" && typeof params.stage_id === "string" ? params.stage_id : "",
    cancelOnReply: raw.cancel_on_reply === true,
    moveToStageId:
      kind === "stage_change" && typeof raw.move_to_stage_on_reply === "string" ? raw.move_to_stage_on_reply : "",
    pipelineId: kind === "lead_created" && typeof params.pipeline_id === "string" ? params.pipeline_id : "",
    tagDoNegocio: kind === "lead_created" && typeof params.tag === "string" ? params.tag : "",
  };
}

function toTriggerConfig(form: TriggerFormState): Record<string, unknown> {
  const cancelOnReply = form.cancelOnReply ? { cancel_on_reply: true } : {};
  // ⚠️ THIS TYPE ALWAYS SAVES THE SWITCH AS ENABLED. The UI shows it enabled
  // (and locked) because there is no choice for this trigger — whoever marks the …
  if (form.kind === "appointment_no_show") return {kind:"appointment_no_show",params:{event_type_ids:form.eventTypeIds},cancel_on_reply:true};
  if (form.kind === "manual") return { kind: "manual", ...cancelOnReply };

  if (form.kind === "stage_change") {
    return {
      kind: "stage_change",
      params: { stage_id: form.stageId },
      ...cancelOnReply,
      // #3974: the companion option to "cancel on reply." When empty, the key
      // is NOT SENT — the engine interprets its absence as "do not move," while a saved `""` …
      ...(form.moveToStageId ? { move_to_stage_on_reply: form.moveToStageId } : {}),
    };
  }

  // Without `params`, there is nothing to match. Every open case in the
  // organization triggers every flow configured this way.
  if (form.kind === "case_opened") return { kind: "case_opened", ...cancelOnReply };
  if (form.kind === "webhook") return { kind: "webhook", ...cancelOnReply };
  if (form.kind === "lead_created") {
    // #4587 — the card filter. Empty does NOT become `params: {}`: without a
    // filter, `trigger_config` remains byte-for-byte as before this change (an existing flow …
    const pipelineId = form.pipelineId.trim();
    const tag = form.tagDoNegocio.trim();
    const filter = {
      ...(pipelineId ? { pipeline_id: pipelineId } : {}),
      ...(tag ? { tag: normalizarTag(tag) } : {}),
    };
    return {
      kind: "lead_created",
      ...(Object.keys(filter).length > 0 ? { params: filter } : {}),
      ...cancelOnReply,
    };
  }

  const segments = form.segments
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (form.kind === "inbound_after_silence") {
    const minutes = minutosDoLimiar(form.thresholdValor, form.thresholdUnidade);
    return {
      kind: "inbound_after_silence",
      params: {
        threshold_minutes: Number.isFinite(minutes) ? minutes : DEFAULT_RETORNO_MINUTES,
        ...(segments.length > 0 ? { segments } : {}),
      },
      ...cancelOnReply,
    };
  }

  const pause = Math.round(form.reentryPauseHours * 60);
  return {
    kind: "silence",
    params: {
      threshold_minutes: form.thresholdMinutes,
      ...(segments.length > 0 ? { segments } : {}),
      ...(pause > 0 ? { reentry_pause_minutes: pause } : {}),
      ...(pause > 0 && form.pauseFromLastSend ? { reentry_pause_basis: "ultimo_envio" } : {}),
      ...(form.maxSilenceMinutes > 0 ? { max_silence_minutes: Math.round(form.maxSilenceMinutes) } : {}),
      ...(form.maxEnrollments > 0
        ? { max_enrollments_por_contato: Math.round(form.maxEnrollments) }
        : {}),
      ...(form.exigeResposta ? { exige_resposta_da_equipe: true } : {}),
    },
    ...cancelOnReply,
  };
}

function summaryLabel(
  cfg: Record<string, unknown>,
  stage: { stageName: string; pipelineName: string } | null,
  t: (text: string) => string = (text) => text,
  /** Pipeline name for the card trigger filter (#4587); null = unresolved. */
  filterPipeline: string | null = null,
): string {
  if(cfg.kind === "appointment_no_show") return t("Trigger: no-show confirmed by the team");
  if (cfg.kind === "silence") {
    const params = cfg.params as
      | { threshold_minutes?: number; reentry_pause_minutes?: number; max_silence_minutes?: number; reentry_pause_basis?: string }
      | undefined;
    const minutes = params?.threshold_minutes;
    const pause = params?.reentry_pause_minutes;
    const limit = params?.max_silence_minutes;
    const detalhe = [
      typeof minutes === "number" ? (typeof limit === "number" && limit > 0 ? `${minutes}–${limit} min` : `${minutes} min`) : null,
      typeof pause === "number" && pause > 0
        ? params?.reentry_pause_basis === "ultimo_envio"
          ? `${t("at most once every")} ${Math.round((pause / 60) * 10) / 10} h`
          : `${t("pause of")} ${Math.round((pause / 60) * 10) / 10} h`
        : null,
    ].filter(Boolean);
    return `${t("Trigger")}: ${t("Silence")}${detalhe.length > 0 ? ` (${detalhe.join(" · ")})` : ""}`;
  }
  if (cfg.kind === "inbound_after_silence") {
    const minutes = (cfg.params as { threshold_minutes?: number } | undefined)?.threshold_minutes;
    const screen = limiarDaTela(typeof minutes === "number" ? minutes : DEFAULT_RETORNO_MINUTES);
    const unit =
      screen.unidade === "days"
        ? screen.valor === 1
          ? t("day")
          : t("days")
        : screen.unidade === "hours"
          ? screen.valor === 1
            ? t("hour")
            : t("hours")
          : screen.valor === 1
            ? t("minute")
            : t("minutes");
    return `${t("Trigger")}: ${t("Client came back")} (${screen.valor} ${unit})`;
  }
  if (cfg.kind === "stage_change") {
    // Until names arrive (or if the stage disappeared from the pipeline), show
    // the TYPE instead of exposing the UUID — this UI never does that. …
    return stage
      ? `${t("Trigger")}: ${t("entered")} «${stage.stageName}» ${t("in")} ${stage.pipelineName}`
      : `${t("Trigger")}: ${t("Pipeline stage")}`;
  }
  if (cfg.kind === "case_opened") return `${t("Trigger")}: ${t("when the agent asks for help")}`;
  if (cfg.kind === "webhook") return t("Triggered by an automation in Webhooks");
  // #4587 — the label shows what is selected: a "Lead created" flow with a
  // filter behaves differently from one without; the closed button is what …
  if (cfg.kind === "lead_created") {
    const p = cfg.params as { pipeline_id?: string; tag?: string } | undefined;
    const parts: string[] = [];
    if (typeof p?.pipeline_id === "string" && p.pipeline_id) {
      parts.push(`${t("in the pipeline")} «${filterPipeline ?? t("chosen")}»`);
    }
    if (typeof p?.tag === "string" && p.tag) parts.push(`${t("with the tag")} «${p.tag}»`);
    return parts.length > 0
      ? `${t("Trigger")}: ${t("Lead created")} (${parts.join(" · ")})`
      : `${t("Trigger")}: ${t("Lead created")}`;
  }
  if (cfg.kind === "manual" || cfg.kind === undefined) return `${t("Trigger")}: ${t("Manual")}`;
  // Legacy `conversation_end` data (raw API) — no dedicated UI, but show it
  // transparently instead of mislabeling it "Manual."
  return `${t("Trigger")}: ${String(cfg.kind)} (${t("unavailable")})`;
}

interface Props {
  flowId: string;
  triggerConfig: Record<string, unknown>;
}

export function TriggerConfigControl({ flowId, triggerConfig }: Props) {
  const t = useT();
  const update = useUpdateTriggerConfig(flowId);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<TriggerFormState>(() => parseTriggerConfig(triggerConfig));
  const [form, setForm] = useState<TriggerFormState>(saved);
  const eventTypes=useQuery({queryKey:["agenda","tipos"],enabled:open&&form.kind==="appointment_no_show",queryFn:async()=>
    (await apiClient.get<{data:Array<{id:string;name:string}>}>("/api/v1/agenda/tipos")).data});
  // Stage data follows the button, not the popover: the closed label needs the
  // stage name instead of showing a generic "Pipeline stage" for a …
  const { etapas: stages, carregando: stagesLoading } = useEtapasDeGatilho();
  const savedInWire = parseTriggerConfig(triggerConfig);
  const savedStage = stages.find((e) => e.stageId === savedInWire.stageId);
  // #4587 — the filter's pipeline name, so the closed button says WHICH pipeline.
  const filterPipeline = savedInWire.pipelineId
    ? (stages.find((e) => e.pipelineId === savedInWire.pipelineId)?.pipelineName ?? null)
    : null;

  // Re-sync with the persisted value while the popover is CLOSED — never
  // during an edit in progress (same principle as the canvas's `savedGraph`).
  useEffect(() => {
    if (open) return;
    const next = parseTriggerConfig(triggerConfig);
    setSaved(next);
    setForm(next);
  }, [triggerConfig, open]);

  const returnMinutes = minutosDoLimiar(form.thresholdValor, form.thresholdUnidade);
  const retornoInvalid =
    form.kind === "inbound_after_silence" && !limiarValido(returnMinutes);
  const invalidPause =
    form.kind === "silence" &&
    (!Number.isFinite(form.reentryPauseHours) || form.reentryPauseHours < 0 || form.reentryPauseHours > MAX_PAUSE_HOURS);
  const invalidLimit =
    form.kind === "silence" &&
    form.maxSilenceMinutes !== 0 &&
    (!Number.isFinite(form.maxSilenceMinutes) ||
      form.maxSilenceMinutes <= form.thresholdMinutes ||
      form.maxSilenceMinutes > MAX_SILENCE_MINUTES);
  const thresholdInvalid =
    (form.kind === "silence" &&
      (!Number.isFinite(form.thresholdMinutes) || form.thresholdMinutes < MIN_THRESHOLD_MINUTES)) ||
    retornoInvalid ||
    invalidPause ||
    invalidLimit;
  // A stage trigger without a selected stage is not a draft: it would leave a
  // flow active without ever firing. Publish rejects it; Save rejects it first.
  const stageInvalid = form.kind === "stage_change" && form.stageId.trim().length === 0;
  const dirty =
    form.kind !== saved.kind ||
    (form.kind === "appointment_no_show" && form.eventTypeIds.join() !== saved.eventTypeIds.join()) ||
    form.cancelOnReply !== saved.cancelOnReply ||
    (form.kind === "silence" &&
      (form.thresholdMinutes !== saved.thresholdMinutes ||
        form.segments !== saved.segments ||
        form.reentryPauseHours !== saved.reentryPauseHours ||
        form.maxSilenceMinutes !== saved.maxSilenceMinutes ||
        form.maxEnrollments !== saved.maxEnrollments ||
        form.exigeResposta !== saved.exigeResposta ||
        form.pauseFromLastSend !== saved.pauseFromLastSend)) ||
    (form.kind === "inbound_after_silence" &&
      (form.thresholdValor !== saved.thresholdValor ||
        form.thresholdUnidade !== saved.thresholdUnidade ||
        form.segments !== saved.segments)) ||
    (form.kind === "stage_change" && form.stageId !== saved.stageId) ||
    (form.kind === "stage_change" && form.moveToStageId !== saved.moveToStageId) ||
    (form.kind === "lead_created" &&
      (form.pipelineId !== saved.pipelineId || form.tagDoNegocio !== saved.tagDoNegocio));

  const onSave = () => {
    if (thresholdInvalid || stageInvalid) return;
    update.mutate(toTriggerConfig(form), {
      onSuccess: () => {
        setSaved(form);
        setOpen(false);
      },
    });
  };

  // Two stages with the same name in different pipelines need the group header
  // to distinguish them.
  const pipelines = etapasPorFunil(stages);

  // The destination stage for "move on reply" (#3974) must be in the SAME
  // pipeline as the trigger stage:
  const triggerPipeline = stages.find((e) => e.stageId === form.stageId)?.pipelineId ?? null;
  const triggerPipelineStages = triggerPipeline ? stages.filter((e) => e.pipelineId === triggerPipeline) : [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="trigger-config-button">
          {summaryLabel(triggerConfig, savedStage ?? null, t, filterPipeline)}
        </Button>
      </PopoverTrigger>
      {/* The panel grows for the silence trigger (threshold, limit, segments, pause):
          on a 720px screen, "Save trigger" was below the fold with no scrolling.
          Use the same approach as `SelectContent` (Radix available height + scrolling). */}
      <PopoverContent
        className="w-80 max-h-(--radix-popover-content-available-height) overflow-y-auto"
        align="end"
        data-testid="trigger-config-panel"
      >
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="trigger-kind">{t("Trigger type")}</Label>
            <Select
              value={form.kind}
              onValueChange={(v) =>
                setForm((f) => {
                  const kind = v as TriggerKind;
                  if (kind === "inbound_after_silence" && f.kind !== "inbound_after_silence") {
                    const screen = limiarDaTela(DEFAULT_RETORNO_MINUTES);
                    return { ...f, kind, thresholdValor: screen.valor, thresholdUnidade: screen.unidade };
                  }
                  return { ...f, kind };
                })
              }
            >
              <SelectTrigger id="trigger-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">{t(KIND_LABEL.manual)}</SelectItem>
                <SelectItem value="silence">{t(KIND_LABEL.silence)}</SelectItem>
                <SelectItem value="stage_change">{t(KIND_LABEL.stage_change)}</SelectItem>
                <SelectItem value="appointment_no_show">{t(KIND_LABEL.appointment_no_show)}</SelectItem>
                <SelectItem value="case_opened">{t(KIND_LABEL.case_opened)}</SelectItem>
                <SelectItem value="inbound_after_silence">{t(KIND_LABEL.inbound_after_silence)}</SelectItem>
                <SelectItem value="lead_created">{t(KIND_LABEL.lead_created)}</SelectItem>
                <SelectItem value="webhook">{t(KIND_LABEL.webhook)}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {form.kind === "stage_change" && (
            <div className="space-y-2">
              <Label htmlFor="trigger-stage">{t("Stage that triggers the flow")}</Label>
              <Select
                value={form.stageId}
                onValueChange={(v) => setForm((f) => ({ ...f, stageId: v }))}
                disabled={stagesLoading || stages.length === 0}
              >
                <SelectTrigger id="trigger-stage" data-testid="trigger-stage-select" aria-invalid={stageInvalid}>
                  <SelectValue placeholder={stagesLoading ? t("Loading stages…") : t("Choose the stage")} />
                </SelectTrigger>
                <SelectContent>
                  {pipelines.map((pipeline) => (
                    <SelectGroup key={pipeline.id}>
                      <SelectLabel>{pipeline.nome}</SelectLabel>
                      {pipeline.etapas.map((stage) => (
                        // Include the pipeline in the item TEXT, not only in the group header:
                        <SelectItem key={stage.stageId} value={stage.stageId}>
                          {nomeDaEtapa(stage)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {!stagesLoading && stages.length === 0 && (
                <p className="text-xs text-error-fg">
                  {t("No active stage found — create the pipeline before setting up this trigger.")}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {t("The flow starts when a deal enters this stage, whether by dragging it on the board or through automation. Entering the queue takes a few minutes — it's not instant.")}
              </p>
            </div>
          )}

          {form.kind === "appointment_no_show" && <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("Only starts after the team confirms a no-show. Rescheduling, cancellation, or a new reply interrupts the recovery. Another active follow-up prevents it from starting.")}</p>
            <p className="text-xs">{t("Appointment types (none selected = all)")}</p>
            {eventTypes.data?.map(type=><label key={type.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.eventTypeIds.includes(type.id)} onChange={e=>setForm(f=>({...f,eventTypeIds:e.target.checked?[...f.eventTypeIds,type.id]:f.eventTypeIds.filter(id=>id!==type.id)}))}/>{type.name}</label>)}
            {eventTypes.isError?<p role="alert">{t("Couldn't load the appointment types.")}</p>:null}
          </div>}
          {form.kind === "case_opened" && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                {t("The flow starts when the agent opens a case — the moment it indicates it needs a person. There's nothing to choose here: it applies to any case in this account.")}
              </p>
              {/* ⚠️ THIS IS NOT A TIP; IT IS THE PRIMARY SAFEGUARD. Opening a case does not
                  silence the agent: it keeps talking. A flow that speaks at the same
                  moment puts two voices in the same conversation. The delay belongs to
                  the FLOW, and its builder must know this before publishing. */}
              <p className="text-xs text-muted-foreground">
                <strong className="font-medium">{t("Start the flow with a wait.")}</strong> {t("The agent keeps talking after opening the case — without a wait, the client gets two messages at the same time.")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("If the case is resolved before that, the follow-up cancels itself.")}
              </p>
            </div>
          )}

          {form.kind === "lead_created" && (
            <div className="space-y-2">
              {/* #4587 — the card filter. Without it, a card created in another
                  pipeline enrolled the contact in this flow and, because only one
                  active flow is allowed per contact, blocked the correct pipeline's flow. */}
              <div className="space-y-2">
                <Label htmlFor="trigger-lead-pipeline">{t("Pipeline (optional)")}</Label>
                <Select
                  value={form.pipelineId || ANY_PIPELINE}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, pipelineId: v === ANY_PIPELINE ? "" : v }))
                  }
                  disabled={stagesLoading}
                >
                  <SelectTrigger id="trigger-lead-pipeline" data-testid="trigger-lead-pipeline">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY_PIPELINE}>{t("Any pipeline")}</SelectItem>
                    {pipelines.map((pipeline) => (
                      <SelectItem key={pipeline.id} value={pipeline.id}>
                        {pipeline.nome}
                      </SelectItem>
                    ))}
                    {/* A saved pipeline that is not in the list (archived or still
                        loading): show its name instead of leaving the selector
                        blank — the value remains in `trigger_config`. */}
                    {form.pipelineId && !pipelines.some((f) => f.id === form.pipelineId) && (
                      <SelectItem value={form.pipelineId}>
                        {filterPipeline ?? t("chosen")}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="trigger-lead-tag">{t("Deal tag (optional)")}</Label>
                <Input
                  id="trigger-lead-tag"
                  placeholder={t("e.g. vip")}
                  value={form.tagDoNegocio}
                  onChange={(e) => setForm((f) => ({ ...f, tagDoNegocio: e.target.value }))}
                  data-testid="trigger-lead-tag"
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Only starts for deals created in this pipeline and/or with this tag. Blank = any pipeline, any tag.",
                  )}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "The flow starts when a deal is born: the first message that opens the card, a form, or a manual entry. Deals imported via spreadsheet don't enter. Entering the queue takes a few minutes — it's not instant.",
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                <strong className="font-medium">{t("Start the flow with a wait.")}</strong>{" "}
                {t(
                  "Whoever wrote in can get the agent's reply at the same instant — with no wait, two messages go out together.",
                )}
              </p>
            </div>
          )}

          {form.kind === "webhook" && (
            <p className="text-xs text-muted-foreground">
              {t(
                "The flow starts when a rule in Webhooks uses the «Start message flow» action pointing to this published flow.",
              )}
            </p>
          )}

          {form.kind === "inbound_after_silence" && (
            <>
              <div className="space-y-2">
                <Label htmlFor="trigger-retorno-valor">{t("Time without the client messaging")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="trigger-retorno-valor"
                    type="number"
                    min={1}
                    value={form.thresholdValor}
                    onChange={(e) => setForm((f) => ({ ...f, thresholdValor: Number(e.target.value) }))}
                    aria-invalid={retornoInvalid}
                  />
                  <Select
                    value={form.thresholdUnidade}
                    onValueChange={(v) => setForm((f) => ({ ...f, thresholdUnidade: v as UnidadeDeLimiar }))}
                  >
                    <SelectTrigger id="trigger-retorno-unidade" className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UNIDADES_DE_LIMIAR.map((u) => (
                        <SelectItem key={u} value={u}>
                          {t(u === "minutes" ? "minutos" : u === "hours" ? "horas" : "dias")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {retornoInvalid && (
                  <p className="text-xs text-error-fg">
                    {t("Minimum of")} 1 {t("hour")}. {t("Maximum of")} 90 {t("days")}.
                  </p>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "The flow starts when the client writes after going this long without sending a message. It's not the same as silence: silence alerts while they're gone; this alerts when they come back.",
                )}
              </p>
              <div className="space-y-2">
                <Label htmlFor="trigger-retorno-segments">{t("Segments (tags, optional)")}</Label>
                <Input
                  id="trigger-retorno-segments"
                  placeholder={t("e.g.: vip, abandoned-cart")}
                  value={form.segments}
                  onChange={(e) => setForm((f) => ({ ...f, segments: e.target.value }))}
                />
              </div>
            </>
          )}

          {form.kind === "silence" && (
            <>
              <div className="space-y-2">
                <Label htmlFor="trigger-threshold">{t("Minutes of silence")}</Label>
                <Input
                  id="trigger-threshold"
                  type="number"
                  min={MIN_THRESHOLD_MINUTES}
                  value={form.thresholdMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, thresholdMinutes: Number(e.target.value) }))}
                  aria-invalid={thresholdInvalid}
                />
                {thresholdInvalid && !invalidLimit && !invalidPause && (
                  <p className="text-xs text-error-fg">{t("Minimum of")} {MIN_THRESHOLD_MINUTES} {t("minutes.")}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="trigger-max-silence">{t("Maximum silence, in minutes (optional)")}</Label>
                <Input
                  id="trigger-max-silence"
                  type="number"
                  min={0}
                  max={MAX_SILENCE_MINUTES}
                  value={form.maxSilenceMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, maxSilenceMinutes: Number(e.target.value) }))}
                  aria-invalid={invalidLimit}
                  data-testid="trigger-max-silence"
                />
                {invalidLimit && (
                  <p className="text-xs text-error-fg">{t("Must be greater than the minimum and at most 10080 (7 days).")}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t(
                    "With a maximum, the flow only starts while the silence is recent — for example, between 10 and 60 minutes after the client's last message. Anyone who has been quiet for longer is left out. 0 = no maximum.",
                  )}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="trigger-segments">{t("Segments (tags, optional)")}</Label>
                <Input
                  id="trigger-segments"
                  placeholder={t("e.g.: vip, abandoned-cart")}
                  value={form.segments}
                  onChange={(e) => setForm((f) => ({ ...f, segments: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="trigger-reentry-pause">{t("Pause before restarting (hours)")}</Label>
                <Input
                  id="trigger-reentry-pause"
                  type="number"
                  min={0}
                  max={MAX_PAUSE_HOURS}
                  value={form.reentryPauseHours}
                  onChange={(e) => setForm((f) => ({ ...f, reentryPauseHours: Number(e.target.value) }))}
                  aria-invalid={invalidPause}
                  data-testid="trigger-reentry-pause"
                />
                {invalidPause && (
                  <p className="text-xs text-error-fg">{t("Use 0 to 2160 hours (90 days).")}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Applies to anyone who has already gone through this flow and replied or reached the end: it only restarts after this much time without the client writing. Anyone who has never gone through it gets the usual silence time. 0 = no pause.",
                  )}
                </p>
                {form.reentryPauseHours > 0 && (
                  <div className="flex items-start justify-between gap-2">
                    <Label htmlFor="trigger-pause-basis" className="text-xs font-normal leading-snug">
                      {t("Count the pause from this flow's last send (not from the client's last message)")}
                    </Label>
                    <Switch
                      id="trigger-pause-basis"
                      checked={form.pauseFromLastSend}
                      onCheckedChange={(checked) => setForm((f) => ({ ...f, pauseFromLastSend: checked }))}
                      data-testid="trigger-pause-basis"
                    />
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="trigger-max-enrollments">
                  {t("Maximum number of times per contact (optional)")}
                </Label>
                <Input
                  id="trigger-max-enrollments"
                  type="number"
                  min={0}
                  max={50}
                  value={form.maxEnrollments}
                  onChange={(e) => setForm((f) => ({ ...f, maxEnrollments: Number(e.target.value) }))}
                  data-testid="trigger-max-enrollments"
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "The pause above only spaces out the restarts: someone who never replies keeps receiving the flow after each pause, forever. With a limit, the flow stops restarting after this many times. 0 = no limit.",
                  )}
                </p>
              </div>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <Label
                    htmlFor="trigger-exige-resposta"
                    className="text-xs font-normal leading-snug"
                  >
                    {t("Only start if the team has already replied to the customer's last message")}
                  </Label>
                  <Switch
                    id="trigger-exige-resposta"
                    checked={form.exigeResposta}
                    onCheckedChange={(checked) => setForm((f) => ({ ...f, exigeResposta: checked }))}
                    data-testid="trigger-exige-resposta"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Silence time is counted from the customer's last message, and a team message doesn't reset that count — so someone who wrote and hasn't been helped yet also enters the flow. Turn this on when the flow is for people who went quiet, and not for people waiting for a reply.",
                  )}
                </p>
              </div>
            </>
          )}

          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="trigger-cancel-on-reply">{t("Cancel if the lead replies")}</Label>
            {/* ⚠️ DO NOT UNLOCK THIS SWITCH FOR THE NO-SHOW TRIGGER. It is the
                panel's only locked control because there is no choice: a no-show
                sequence exists only for the silence of someone who did not attend. Its
                displayed value goes into `trigger_config` (`toTriggerConfig`),
                and for legacy flows without that field the engine reads it as
                `true` (`lib/followup/reactivity.ts`) — unlocking it here without changing
                both would make the UI misleading again (#3400). */}
            <Switch
              id="trigger-cancel-on-reply"
              checked={form.kind === "appointment_no_show" || form.cancelOnReply}
              disabled={form.kind === "appointment_no_show"}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, cancelOnReply: checked }))}
            />
          </div>

          {/* #3974 — the SIBLING option to "cancelar ao responder", only for the stage
              trigger: it alone knows which card armed it (the deal entering the
              stage above). Other trigger types start the flow without a specific card,
              and moving the contact's deal would choose for the flow's
              author when the contact has two. */}
          {form.kind === "stage_change" && (
            <div className="space-y-2">
              <Label htmlFor="trigger-move-on-reply">
                {t("When the customer replies, move the card to")}
              </Label>
              <Select
                value={form.moveToStageId || DO_NOT_MOVE}
                onValueChange={(v) => setForm((f) => ({ ...f, moveToStageId: v === DO_NOT_MOVE ? "" : v }))}
                disabled={stagesLoading || triggerPipelineStages.length === 0}
              >
                <SelectTrigger id="trigger-move-on-reply" data-testid="trigger-move-on-reply">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DO_NOT_MOVE}>{t("Don't move the card")}</SelectItem>
                  {triggerPipelineStages
                    .filter((stage) => stage.stageId !== form.stageId)
                    .map((stage) => (
                      <SelectItem key={stage.stageId} value={stage.stageId}>
                        {nomeDaEtapa(stage)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t(
                  "The card this trigger set up — the contact's deal that is in the stage above — moves to the chosen stage when the customer replies. Without a card in that stage, nothing moves, and the enrollment trail records the reason.",
                )}
              </p>
            </div>
          )}

          <Button
            type="button"
            size="sm"
            className="w-full"
            disabled={!dirty || thresholdInvalid || stageInvalid || update.isPending}
            onClick={onSave}
            data-testid="trigger-config-save"
          >
            {update.isPending ? t("Saving…") : t("Save trigger")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
