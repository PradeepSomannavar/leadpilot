"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { FlowGraph, FlowNode } from "@/lib/followup/graph-schema";
import type { FollowupFlowSurface } from "@/lib/followup/api-schemas";
import type { RFNode, RFNodeData } from "@/lib/followup/graph-mappers";
import { Trash } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { etapasPorFunil, nomeDaEtapa, useEtapasDeGatilho } from "@/hooks/followup/useEtapasDeGatilho";

import { ActionForm } from "./forms/ActionForm";
import { ClassifyForm } from "./forms/ClassifyForm";
import { CollectForm } from "./forms/CollectForm";
import { ConditionForm } from "./forms/ConditionForm";
import { EndForm } from "./forms/EndForm";
import { InternalTaskForm } from "./forms/InternalTaskForm";
import { MatchReplyForm } from "./forms/MatchReplyForm";
import { MoveLeadForm } from "./forms/MoveLeadForm";
import { EditLeadTagForm } from "./forms/EditLeadTagForm";
import { RepeatForm } from "./forms/RepeatForm";
import { SkillForm } from "./forms/SkillForm";
import { WaitForm } from "./forms/WaitForm";
import type { ConfigOf } from "./forms/shared";
import { NODE_VISUALS } from "./nodes/nodeVisuals";

interface Props {
  node: RFNode;
  onChange: (patch: Partial<RFNodeData>) => void;
  onDelete: () => void;
/** Branches of this node that already have edges — the canvas owns and knows the graph. */
  ramosLigados?: string[];
/** Flow surface — the service flow has its own Start and End nodes. */
  surface?: FollowupFlowSurface;
/** The open flow: the service flow's End node cannot chain to itself. */
  flowId?: string;
/** GRAPH settings, edited at the service flow's Start node. */
  settings?: FlowGraph["settings"];
  onSettingsChange?: (settings: FlowGraph["settings"]) => void;
}

/**
 * Configuration form shell: header, node label, and the type-specific form.
 */
export function NodeConfigPanel({
  node,
  onChange,
  onDelete,
  ramosLigados: connectedBranches,
  surface = "followup",
  flowId,
  settings,
  onSettingsChange,
}: Props) {
  const t = useT();
  const type = node.type as FlowNode["type"];
  const visual = NODE_VISUALS[type];
  const Icon = visual.icon;
  const [label, setLabel] = useState(node.data.label);
  const [labelError, setLabelError] = useState<string | null>(null);

  const commitLabel = (value: string) => {
    setLabel(value);
    if (value.trim().length < 1 || value.length > 60) {
      setLabelError(t("Label must be 1 to 60 characters long."));
      return;
    }
    setLabelError(null);
    onChange({ label: value });
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto" data-testid="node-config-panel">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold text-text">
          <span className={`flex h-6 w-6 items-center justify-center rounded-full ${visual.chipClassName}`}>
            <Icon size={14} aria-hidden />
          </span>
          {t(visual.paletteLabel)}
        </h2>
        <p className="text-sm text-text-muted">
          {t("Changes apply to the draft as you type — save from the publish bar.")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="node-label">{t("Label")}</Label>
        <Input
          id="node-label"
          value={label}
          maxLength={60}
          onChange={(e) => commitLabel(e.target.value)}
        />
        {labelError && <p className="text-xs text-error-fg">{labelError}</p>}
      </div>

      <div className="space-y-4 border-t border-border pt-4">
        {type === "trigger" && surface !== "atendimento" && (
          <div className="space-y-4">
            <p className="text-sm text-text-muted">
              {t(
                "Flow start — no additional configuration. The trigger (manual, stage change, silence, or conversation end) is defined in the flow's settings.",
              )}
            </p>
            <InternalOnlyMarker settings={settings} onSettingsChange={onSettingsChange} />
          </div>
        )}
        {type === "trigger" && surface === "atendimento" && (
          <ServiceFlowSettings settings={settings} onSettingsChange={onSettingsChange} />
        )}
        {type === "wait" && (
          <WaitForm config={node.data.config as ConfigOf<"wait">} onChange={(config) => onChange({ config })} />
        )}
        {type === "condition" && (
          <ConditionForm
            config={node.data.config as ConfigOf<"condition">}
            onChange={(config) => onChange({ config })}
            ramosLigados={connectedBranches}
          />
        )}
        {type === "ai_classify" && (
          <ClassifyForm
            config={node.data.config as ConfigOf<"ai_classify">}
            onChange={(config) => onChange({ config })}
          />
        )}
        {type === "match_reply" && (
          <MatchReplyForm
            config={node.data.config as ConfigOf<"match_reply">}
            onChange={(config) => onChange({ config })}
          />
        )}
        {type === "repeat" && (
          <RepeatForm
            config={node.data.config as ConfigOf<"repeat">}
            onChange={(config) => onChange({ config })}
          />
        )}
        {type === "collect" && (
          <CollectForm config={node.data.config as ConfigOf<"collect">} onChange={(config) => onChange({ config })} />
        )}
        {type === "skill" && (
          <SkillForm config={node.data.config as ConfigOf<"skill">} onChange={(config) => onChange({ config })} />
        )}
        {type === "action" && (
          <ActionForm config={node.data.config as ConfigOf<"action">} onChange={(config) => onChange({ config })} />
        )}
        {type === "internal_task" && (
          <InternalTaskForm
            config={node.data.config as ConfigOf<"internal_task">}
            onChange={(config) => onChange({ config })}
          />
        )}
        {/* #2065 — the two action nodes that do not speak with the customer. */}
        {type === "move_lead" && (
          <MoveLeadForm config={node.data.config as ConfigOf<"move_lead">} onChange={(config) => onChange({ config })} />
        )}
        {type === "edit_lead_tag" && (
          <EditLeadTagForm
            config={node.data.config as ConfigOf<"edit_lead_tag">}
            onChange={(config) => onChange({ config })}
          />
        )}
        {type === "end" && (
          <EndForm
            config={node.data.config as ConfigOf<"end">}
            onChange={(config) => onChange({ config })}
            surface={surface}
            {...(flowId !== undefined ? { flowId } : {})}
          />
        )}
      </div>

      <div className="mt-auto border-t border-border pt-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full text-destructive"
          data-testid="delete-node"
          onClick={onDelete}
        >
          <Trash size={14} aria-hidden className="mr-1" />
          {t("Delete node")}
        </Button>
      </div>
    </div>
  );
}

/**
 * INTERNAL ONLY (#1540) — the marker telling `validate-publish` that this flow
 * does not communicate with the customer.
 */
function InternalOnlyMarker({
  settings,
  onSettingsChange,
}: {
  settings?: FlowGraph["settings"];
  onSettingsChange?: (settings: FlowGraph["settings"]) => void;
}) {
  const t = useT();
  const marcado = settings?.somente_interno === true;
// `max_tentativas_pergunta` is REQUIRED in the graph schema:
  const base: NonNullable<FlowGraph["settings"]> = {
    max_tentativas_pergunta: settings?.max_tentativas_pergunta ?? 3,
    ...settings,
  };
  return (
    <div className="space-y-1" data-testid="somente-interno">
      <label className="flex cursor-pointer items-center gap-2" htmlFor="fluxo-somente-interno">
        <Switch
          id="fluxo-somente-interno"
          checked={marcado}
          onCheckedChange={(v) => {
            if (v) {
              onSettingsChange?.({ ...base, somente_interno: true });
              return;
            }
            const { somente_interno: _previous, ...remaining } = base;
            onSettingsChange?.(remaining);
          }}
        />
        <span className="text-sm font-medium text-text">{t("Internal only")}</span>
      </label>
      <p className="text-xs text-text-muted">
        {t(
          "The entire flow doesn't talk to the client: publishing rejects any node that sends a message.",
        )}
      </p>
    </div>
  );
}

/** The service FLOW's Start node: how it begins and how many times it retries. */
function ServiceFlowSettings({
  settings,
  onSettingsChange,
}: {
  settings?: FlowGraph["settings"];
  onSettingsChange?: (settings: FlowGraph["settings"]) => void;
}) {
  const t = useT();
  const current = { max_tentativas_pergunta: settings?.max_tentativas_pergunta ?? 3, ...settings };
  const [triggers, setTriggers] = useState((settings?.gatilhos ?? []).join(", "));
  const save = (patch: Partial<NonNullable<FlowGraph["settings"]>>) => onSettingsChange?.({ ...current, ...patch });
// #2630 — PIPELINE STAGES. The selector shows "Stage · Pipeline" (the pipeline
// is included in the item text, as in the stage trigger:
  const { etapas: stages, carregando: stagesLoading, falhou: stagesFailed } = useEtapasDeGatilho();
  const pipelines = etapasPorFunil(stages);
  const pipelineStages = settings?.etapas_do_funil ?? [];
  const toggleStage = (stageId: string) => {
    const list = pipelineStages.includes(stageId)
      ? pipelineStages.filter((id) => id !== stageId)
      : [...pipelineStages, stageId].slice(0, 30);
    const { etapas_do_funil: _previous, ...remaining } = current;
// With no stages selected, the key is OMITTED from the graph (returning to the
// default), as with trigger words: storing `[]` would only bloat the jsonb.
    onSettingsChange?.(list.length > 0 ? { ...remaining, etapas_do_funil: list } : remaining);
  };
  const whole = (value: string, min: number, max: number): number | null => {
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };

  return (
    <div className="space-y-4" data-testid="configuracoes-do-roteiro">
      <p className="text-sm text-text-muted">
        {t(
          "The script starts when the customer's message has a trigger word, when an intent router points to it, or when the customer's card enters a stage chosen below — once per entry into the stage, not while it stays there.",
        )}
      </p>
      <div className="space-y-2">
        <Label htmlFor="roteiro-gatilhos">{t("Trigger words (separate with a comma)")}</Label>
        <Input
          id="roteiro-gatilhos"
          value={triggers}
          onChange={(e) => {
            setTriggers(e.target.value);
            const list = e.target.value
              .split(",")
              .map((g) => g.trim())
              .filter((g) => g.length > 0)
              .slice(0, 30);
            const { gatilhos: _previous, ...remaining } = current;
            onSettingsChange?.(list.length > 0 ? { ...remaining, gatilhos: list } : remaining);
          }}
        />
      </div>
      <div className="space-y-2 border-t border-border pt-4" data-testid="roteiro-etapas-do-funil">
        <p className="text-sm font-medium text-text">{t("Start when the card enters the stage")}</p>
        <p className="text-xs text-text-muted">
          {t(
            "Check the pipeline stages where this script should start on its own. It applies from the next turn of that customer's conversation onward — it isn't instant. Cards already in the stage when you check it also start, on the customer's next message.",
          )}
        </p>
        {stagesLoading && <p className="text-xs text-text-muted">{t("Loading stages…")}</p>}
        {!stagesLoading && stagesFailed && (
          <p role="alert" className="text-xs text-error-fg">
            {t("We couldn't load the pipeline stages. Reload the page to choose a stage.")}
          </p>
        )}
        {!stagesLoading && !stagesFailed && stages.length === 0 && (
          <p className="text-xs text-text-muted">
            {t("No active stage found — create the pipeline before choosing a stage here.")}
          </p>
        )}
        <div className="max-h-56 space-y-3 overflow-y-auto">
          {pipelines.map((pipeline) => (
            <div key={pipeline.id} className="space-y-1">
              <p className="text-xs font-medium text-text">{pipeline.nome}</p>
              {pipeline.etapas.map((stage) => (
                <label key={stage.stageId} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={pipelineStages.includes(stage.stageId)}
                    onChange={() => toggleStage(stage.stageId)}
                  />
                  {nomeDaEtapa(stage)}
                </label>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="roteiro-tentativas">{t("Maximum attempts per question")}</Label>
        <Input
          id="roteiro-tentativas"
          type="number"
          min={1}
          max={10}
          defaultValue={current.max_tentativas_pergunta}
          onChange={(e) => {
            const n = whole(e.target.value, 1, 10);
            if (n !== null) save({ max_tentativas_pergunta: n });
          }}
        />
        <p className="text-xs text-text-muted">
          {t("After that many times with no answer, the question is closed as unanswered and stops being asked.")}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="roteiro-prazo">{t("Close the script after how many hours with no reply")}</Label>
        <Input
          id="roteiro-prazo"
          type="number"
          min={1}
          max={720}
          placeholder="72"
          defaultValue={settings?.expira_em_horas ?? ""}
          onChange={(e) => {
            if (e.target.value.trim() === "") {
              const { expira_em_horas: _previous, ...remaining } = current;
              onSettingsChange?.(remaining);
              return;
            }
            const n = whole(e.target.value, 1, 720);
            if (n !== null) save({ expira_em_horas: n });
          }}
        />
        <p className="text-xs text-text-muted">{t("Blank closes the script after 72 hours with no reply.")}</p>
      </div>
      {/* #1130 (@vgamkt): the default is NOT to restart for contacts who already completed it. */}
      <div className="space-y-1" data-testid="roteiro-pode-recomecar">
        <label className="flex cursor-pointer items-center gap-2" htmlFor="roteiro-recomeca">
          <Switch
            id="roteiro-recomeca"
            checked={settings?.pode_recomecar === true}
            onCheckedChange={(v) => {
              if (v) {
                save({ pode_recomecar: true });
                return;
              }
              const { pode_recomecar: _previous, ...remaining } = current;
              onSettingsChange?.(remaining);
            }}
          />
          <span className="text-sm font-medium text-text">
            {t("Can restart for those who already finished it")}
          </span>
        </label>
        <p className="text-xs text-text-muted">
          {t(
            "Off, a client who already answered everything doesn't get the same questions again, even if they repeat the trigger word. Turn it on for scripts that repeat, like scheduling.",
          )}
        </p>
      </div>
    </div>
  );
}
