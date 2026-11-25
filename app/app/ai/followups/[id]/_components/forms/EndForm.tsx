"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useFollowupFlows } from "@/hooks/followup/useFollowupFlows";
import type { FollowupFlowSurface } from "@/lib/followup/api-schemas";
import { endConfigSchema } from "@/lib/followup/graph-schema";
import { RESULTADOS_DO_FIM, opcoes, type ResultadoDoFim } from "@/lib/followup/vocabulario";
import { useT } from "@/hooks/i18n/useT";

import type { ConfigOf } from "./shared";

type FinishType = "nada" | "ia" | "skill" | "proximo_fluxo";

/**
 * Intentionally LOCAL labels: `ao_finalizar` is a union of literals (a structural
 * discriminant), not a wire enum — the vocabulary invariant does not cover it. …
 */
export const ACOES_AO_FINALIZAR: ReadonlyArray<{ valor: FinishType; rotulo: string }> = [
  { valor: "nada", rotulo: "Nothing (just ends)" },
  { valor: "ia", rotulo: "Return to AI" },
  { valor: "skill", rotulo: "Call a skill" },
  { valor: "proximo_fluxo", rotulo: "Start another support flow" },
];

export function EndForm({
  config,
  onChange,
  surface = "followup",
  flowId,
}: {
  config: ConfigOf<"end">;
  onChange: (c: ConfigOf<"end">) => void;
  /**
   * In a SERVICE FLOW, the engine determines the outcome (completed or exhausted, PR 2),
   * and the choice is what happens on completion. For FOLLOW-UPS, it is the reverse:
   */
  surface?: FollowupFlowSurface;
/** The open service flow — it cannot chain to itself (the engine would silently ignore it). */
  flowId?: string;
}) {
  const fromServiceFlow = surface === "atendimento";
  const t = useT();
  const [outcome, setOutcome] = useState(config.outcome);
  const [note, setNote] = useState(config.note ?? "");
  const [finishType, setFinishType] = useState<FinishType>(config.ao_finalizar?.tipo ?? "nada");
  const [finishPrompt, setFinishPrompt] = useState(
    config.ao_finalizar?.tipo === "ia" ? (config.ao_finalizar.prompt ?? "") : "",
  );
  const [finishSkill, setFinishSkill] = useState(
    config.ao_finalizar?.tipo === "skill" ? config.ao_finalizar.skill_name : "",
  );
  const [finishFlow, setFinishFlow] = useState(
    config.ao_finalizar?.tipo === "proximo_fluxo" ? config.ao_finalizar.fluxo : "",
  );
  const [error, setError] = useState<string | null>(null);
// Eligible service flows to chain. `react-query` caches by surface key, so
// opening several End nodes does not repeat the query.
  const fluxos = useFollowupFlows({ surface: "atendimento", enabled: fromServiceFlow });

  const commit = (next: {
    outcome: ResultadoDoFim;
    note: string;
    finishTipo: FinishType;
    finishPrompt: string;
    finishSkill: string;
    finishFluxo: string;
  }) => {
    const onFinish =
      next.finishTipo === "nada"
        ? undefined
        : next.finishTipo === "ia"
          ? { tipo: "ia" as const, ...(next.finishPrompt.trim() ? { prompt: next.finishPrompt } : {}) }
          : next.finishTipo === "proximo_fluxo"
            ? { tipo: "proximo_fluxo" as const, fluxo: next.finishFluxo }
            : { tipo: "skill" as const, skill_name: next.finishSkill };
    const candidate = {
      outcome: next.outcome,
      ...(next.note.trim() ? { note: next.note } : {}),
      ...(onFinish ? { ao_finalizar: onFinish } : {}),
    };
    const parsed = endConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    onChange(parsed.data);
  };

  const state = { outcome, note, finishTipo: finishType, finishPrompt, finishSkill, finishFluxo: finishFlow };

  return (
    <div className="space-y-3">
      {!fromServiceFlow && (
        <div className="space-y-2">
          <Label htmlFor="end-outcome">{t("Result")}</Label>
          <Select
            value={outcome}
            onValueChange={(v) => {
              const next = v as ResultadoDoFim;
              setOutcome(next);
              commit({ ...state, outcome: next });
            }}
          >
            <SelectTrigger id="end-outcome">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {opcoes(RESULTADOS_DO_FIM).map(({ valor: value, rotulo: label }) => (
                <SelectItem key={value} value={value}>
                  {t(label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="end-note">{t("Note (optional)")}</Label>
        <Textarea
          id="end-note"
          maxLength={200}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            commit({ ...state, note: e.target.value });
          }}
        />
      </div>

      {fromServiceFlow && (
        <div className="space-y-2 border-t border-border pt-3">
          <Label htmlFor="end-finish">{t("When it finishes, what to do")}</Label>
          <Select
            value={finishType}
            onValueChange={(v) => {
              const next = v as FinishType;
              setFinishType(next);
              commit({ ...state, finishTipo: next });
            }}
          >
            <SelectTrigger id="end-finish">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACOES_AO_FINALIZAR.map(({ valor: value, rotulo: label }) => (
                <SelectItem key={value} value={value}>
                  {t(label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-text-muted">
            {t("Applies to the support flow: what happens when the client finishes the questions.")}
          </p>

          {finishType === "ia" && (
            <div className="space-y-2">
              <Label htmlFor="end-finish-prompt">{t("Guidance for the AI (optional)")}</Label>
              <Textarea
                id="end-finish-prompt"
                maxLength={1000}
                value={finishPrompt}
                onChange={(e) => {
                  setFinishPrompt(e.target.value);
                  commit({ ...state, finishPrompt: e.target.value });
                }}
              />
            </div>
          )}

          {finishType === "skill" && (
            <div className="space-y-2">
              <Label htmlFor="end-finish-skill">{t("Skill name")}</Label>
              <Input
                id="end-finish-skill"
                maxLength={80}
                value={finishSkill}
                onChange={(e) => {
                  setFinishSkill(e.target.value);
                  commit({ ...state, finishSkill: e.target.value });
                }}
              />
              <p className="text-xs text-text-muted">
                {t("E.g.: payment-closing, catalog-presentation.")}
              </p>
            </div>
          )}

          {finishType === "proximo_fluxo" && (
            <div className="space-y-2">
              <Label htmlFor="end-finish-fluxo">{t("Next flow")}</Label>
              <Select
                value={finishFlow || "__none__"}
                onValueChange={(v) => {
                  const next = v === "__none__" ? "" : v;
                  setFinishFlow(next);
                  commit({ ...state, finishFluxo: next });
                }}
              >
                <SelectTrigger id="end-finish-fluxo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("Choose a flow")}</SelectItem>
                  {(fluxos.data ?? [])
                    .filter((f) => f.status === "active" && f.id !== flowId)
                    .map((f) => (
                      <SelectItem key={f.id} value={f.id}>
                        {f.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-text-muted">
                {t(
                  "When this flow finishes, the next one starts on its own — what the client already answered still applies.",
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-xs text-error-fg">{error}</p>}
    </div>
  );
}
