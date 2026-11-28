"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { conditionConfigSchema, nodeBranches } from "@/lib/followup/graph-schema";
import {
  CAMPOS_DA_CONDICAO,
  COMBINADORES,
  comparador,
  comparadoresDoCampo,
  fraseDaCondicao,
  opcoes,
  regraValeSempre,
  temFormaDeId,
  type CampoDaCondicao,
  type Combinador,
  type OperadorDaCondicao,
} from "@/lib/followup/vocabulario";
import { Plus, Trash } from "@/lib/ui/icons";
import { etapasPorFunil, nomeDaEtapa } from "@/hooks/followup/useEtapasDeGatilho";
import { useT } from "@/hooks/i18n/useT";

import { useEtapasDoFluxo } from "../EtapasDoFluxo";
import { regraEmBranco } from "../nodes/nodeVisuals";
import type { ConfigOf } from "./shared";

/**
 * Changing fields can orphan the operator: `gte` makes sense for "steps
 * taken" and is never true for a "tag".
 */
function isValidOperatorFor(field: CampoDaCondicao, current: OperadorDaCondicao): OperadorDaCondicao {
  if (comparador(field, current).oferecido) return current;
  return comparadoresDoCampo(field)[0]!.op;
}

type ConditionConfig = ConfigOf<"condition">;
type Check = ConditionConfig["checks"][number];
type Branching = NonNullable<ConditionConfig["branching"]>;

/** A new ID that does not collide with existing ones. Intentionally opaque: it
 *  identifies the output and must not change when the user edits its label. */
function newRuleId(usados: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const candidate = `regra-${n}`;
    if (!usados.has(candidate)) return candidate;
  }
}

/** In "one output per rule" mode, every rule needs an ID for the edge to reference. */
function withStableIds(checks: Check[]): Check[] {
  const usados = new Set(checks.flatMap((c) => (c.id === undefined ? [] : [c.id])));
  return checks.map((c) => {
    if (c.id !== undefined) return c;
    const id = newRuleId(usados);
    usados.add(id);
    return { ...c, id };
  });
}

export function ConditionForm({
  config,
  onChange,
  ramosLigados: connectedBranches = [],
}: {
  config: ConditionConfig;
  onChange: (c: ConditionConfig) => void;
/** Branches of this node that currently have edges — warn before leaving any orphaned. */
  ramosLigados?: string[];
}) {
  const t = useT();
  const { etapas: stages, carregando: stagesLoading, falhou: stagesFailed, nomes: names } = useEtapasDoFluxo();
  const pipelines = etapasPorFunil(stages);
  const [combinator, setCombinator] = useState(config.combinator);
  const [branching, setBranching] = useState<Branching>(config.branching ?? "combined");
  const [checks, setChecks] = useState(config.checks);
  const [error, setError] = useState<string | null>(null);
/** A pending mode change awaiting confirmation, including how many connections it would orphan. */
  const [pendingModeChange, setPendingModeChange] = useState<{ modo: Branching; orfas: number } | null>(null);

/** Receives an OBJECT describing what changed, not a positional list of fields: */
  const commit = (next: {
    combinator?: Combinador;
    branching?: Branching;
    checks?: Check[];
  }) => {
    const modo = next.branching ?? branching;
    const candidate: ConditionConfig = {
      combinator: next.combinator ?? combinator,
// Written only in the new mode: editing a legacy flow node does not start
// saving a key it never had.
      ...(modo === "per_check" ? { branching: modo } : {}),
      checks: next.checks ?? checks,
    };
    const parsed = conditionConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    onChange(parsed.data);
  };

/** How many existing connections lose their output if the node switches to `modo`. */
  const orfasSe = (modo: Branching): number => {
    const checksDoModo = modo === "per_check" ? withStableIds(checks) : checks;
    const idsAfter = new Set(
      nodeBranches({ type: "condition", config: { combinator, branching: modo, checks: checksDoModo } }).map(
        (b) => b.id,
      ),
    );
    return connectedBranches.filter((id) => !idsAfter.has(id)).length;
  };

  const applyMode = (modo: Branching) => {
    const nextChecks = modo === "per_check" ? withStableIds(checks) : checks;
    setBranching(modo);
    setChecks(nextChecks);
    setPendingModeChange(null);
    commit({ branching: modo, checks: nextChecks });
  };

  const requestMode = (modo: Branching) => {
    if (modo === branching) return;
    const orfas = orfasSe(modo);
    if (orfas > 0) {
      setPendingModeChange({ modo, orfas });
      return;
    }
    applyMode(modo);
  };

  const perRule = branching === "per_check";

  const changeValue = (idx: number, value: string | number) => {
    const next = checks.map((c, i) => (i === idx ? { ...c, value: value } : c));
    setChecks(next);
    commit({ checks: next });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="cond-branching">{t("How the rules decide the path")}</Label>
        <Select value={branching} onValueChange={(v) => requestMode(v as Branching)}>
          <SelectTrigger id="cond-branching">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="combined">{t("Evaluate the rules together (one yes output and one no output)")}</SelectItem>
            <SelectItem value="per_check">{t("One output per rule")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {pendingModeChange && (
        <div className="space-y-2 rounded-sm border border-warning bg-warning-bg p-2" data-testid="cond-troca-aviso">
          <p className="text-xs leading-snug text-warning-fg">
            {t("Switching modes leaves")} {pendingModeChange.orfas}{" "}
            {pendingModeChange.orfas === 1 ? t("connection with no output") : t("connections with no output")}{" "}
            {t("on this node. They stay drawn, but stop leading anywhere until you reconnect them.")}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={() => applyMode(pendingModeChange.modo)}>
              {t("Switch anyway")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPendingModeChange(null)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      )}

      {/* The combiner appears only in the mode where it affects decisions. In
          one-output-per-rule mode, rules route rather than vote — the engine never reads
          this field. Showing a control with no effect repeats the defect
          the card subtitle had. The text comes from the vocabulary, not personal wording. */}
      {!perRule && (
        <div className="space-y-2">
          <Label htmlFor="cond-combinator">{t("Follow this path when")}</Label>
          <Select
            value={combinator}
            onValueChange={(v) => {
              const next = v as Combinador;
              setCombinator(next);
              commit({ combinator: next });
            }}
          >
            <SelectTrigger id="cond-combinator">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {opcoes(COMBINADORES).map(({ valor: value, rotulo: label }) => (
                <SelectItem key={value} value={value}>
                  {t(label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-3">
        {checks.map((check, idx) => (
          <div key={check.id ?? idx} className="space-y-2 rounded-sm border border-border p-2" data-testid={`condition-check-${idx}`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-text-muted">{t("Condition")} {idx + 1}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("Remove condition")}
                disabled={checks.length <= 1}
                onClick={() => {
                  const next = checks.filter((_, i) => i !== idx);
                  setChecks(next);
                  commit({ checks: next });
                }}
              >
                <Trash size={14} aria-hidden />
              </Button>
            </div>
            {perRule && (
              <Input
                aria-label={`${t("Output name")} ${idx + 1}`}
                placeholder={t("Name for this output (optional)")}
                value={check.label ?? ""}
                onChange={(e) => {
                  const text = e.target.value;
                  const next = checks.map((c, i) =>
// Without text, omit the field from the rule instead of saving an empty string:
                    i === idx ? { ...c, ...(text === "" ? { label: undefined } : { label: text }) } : c,
                  );
                  setChecks(next);
                  commit({ checks: next });
                }}
              />
            )}
            <Select
              value={check.field}
              onValueChange={(v) => {
                const field = v as CampoDaCondicao;
// The value does NOT survive a field change: "3" steps became stage
// "3", and a stage ID became a tag — a rule with …
                const next = checks.map((c, i) => {
                  if (i !== idx) return c;
                  const changed = {
                    ...c,
                    field: field,
                    op: isValidOperatorFor(field, c.op),
// The date rule starts at 0 days = "today or earlier," which
// is the case most people want;
                    value: field === "lead_date" ? 0 : "",
                  };
// This key belongs only to the date rule: keeping it would
// save `fim_teste` on a tag rule, and publish …
                  if (field !== "lead_date") delete (changed as { key?: string }).key;
                  return changed;
                });
                setChecks(next);
                commit({ checks: next });
              }}
            >
              <SelectTrigger aria-label={t("Field")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(CAMPOS_DA_CONDICAO) as CampoDaCondicao[]).map((f) => (
                  <SelectItem key={f} value={f}>
                    {t(CAMPOS_DA_CONDICAO[f].rotulo)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={check.op}
              onValueChange={(v) => {
                const next = checks.map((c, i) => (i === idx ? { ...c, op: v as OperadorDaCondicao } : c));
                setChecks(next);
                commit({ checks: next });
              }}
            >
              <SelectTrigger aria-label={t("Operator")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {comparadoresDoCampo(check.field).map(({ op, rotulo: label }) => (
                  <SelectItem key={op} value={op}>
                    {t(label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {CAMPOS_DA_CONDICAO[check.field].tipoDeValor === "etapa" ? (
// The stage is SELECTED, never typed: the engine compares
// `stage_id`, and a text field would ask the clinic owner to …
              <StageValue
                valor={String(check.value).trim()}
                funis={pipelines}
                carregando={stagesLoading}
                falhou={stagesFailed}
                onEscolher={(stageId) => changeValue(idx, stageId)}
              />
            ) : CAMPOS_DA_CONDICAO[check.field].tipoDeValor === "dias" ? (
// TWO inputs, because the date rule has two parts: WHICH
// deal field stores the date, and HOW MANY days of lead time.
              <div className="grid gap-2">
                <Input
                  aria-label={t("Deal field with the date")}
                  placeholder={t("E.g.: fim_teste")}
                  value={String((check as { key?: string }).key ?? "")}
                  onChange={(e) => {
                    const next = checks.map((c, i) =>
                      i === idx ? { ...c, key: e.target.value.trim() } : c,
                    );
                    setChecks(next);
                    commit({ checks: next });
                  }}
                />
                <Input
                  aria-label={t("Deadline in days")}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  placeholder={t("0 = includes today")}
                  value={String(check.value)}
// The engine expects a number, as with "steps taken": saving text would
// make the date incomparable and the rule would always return false.
                  onChange={(e) => {
                    const bruto = e.target.value.trim();
                    changeValue(idx, /^\d+$/.test(bruto) ? Number(bruto) : bruto);
                  }}
                />
                <p className="text-xs text-text-muted">
                  {t(
                    "The field is the same name used on the deal record. The deadline counts in calendar days in the organization's time zone; 0 includes today.",
                  )}
                </p>
              </div>
            ) : CAMPOS_DA_CONDICAO[check.field].tipoDeValor === "numero" ? (
              <Input
                aria-label={t("Value")}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                placeholder={t("E.g.: 3")}
                value={String(check.value)}
// Steps are a NUMBER in the engine. Saving the typed text made
// `≥ "3"` never match and `≠ "3"` always match.
                onChange={(e) => {
                  const bruto = e.target.value;
                  changeValue(idx, /^-?\d+$/.test(bruto.trim()) ? Number(bruto) : bruto);
                }}
              />
            ) : (
              <Input
                aria-label={t("Value")}
                placeholder={t("Value")}
                value={String(check.value)}
                onChange={(e) => changeValue(idx, e.target.value)}
              />
            )}
            {/* The complete sentence for users unsure what the three fields
                above mean together — plus a warning when the engine can never satisfy the pair. */}
            <p className="text-xs text-text-muted">{fraseDaCondicao(check.field, check.op, check.value, names)}</p>
            {comparador(check.field, check.op).aviso && (
              <p className="text-xs text-warning-fg">{t(comparador(check.field, check.op).aviso!)}</p>
            )}
            {regraValeSempre(check.field, check.op, check.value) && (
              <p className="text-xs text-warning-fg" data-testid={`regra-vale-sempre-${idx}`}>
                {t("This rule applies to every contact. Its output leads everyone, and the following outputs are never used.")}
              </p>
            )}
          </div>
        ))}
      </div>

      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={checks.length >= 10}
        onClick={() => {
          const newItem: Check = regraEmBranco();
          const next = perRule
            ? withStableIds([...checks, newItem])
            : [...checks, newItem];
          setChecks(next);
          commit({ checks: next });
        }}
      >
        <Plus size={14} aria-hidden className="mr-1" /> {t("Condition")}
      </Button>
      {error && <p className="text-xs text-error-fg">{error}</p>}
    </div>
  );
}

/**
 * The rule's stage selector, grouped by pipeline. A saved value that is not
 * an active stage appears as a WARNING, not an option:
 */
function StageValue({
  valor: value,
  funis: pipelines,
  carregando: loading,
  falhou,
  onEscolher: onChoose,
}: {
  valor: string;
  funis: ReturnType<typeof etapasPorFunil>;
  carregando: boolean;
  falhou: boolean;
  onEscolher: (stageId: string) => void;
}) {
  const t = useT();
  const known = pipelines.some((f) => f.etapas.some((e) => e.stageId === value));
// An empty list caused by FAILURE is not the same as having no stages: flagging
// the rule here would blame the flow for a failed query.
  const noStages = !loading && !falhou && pipelines.length === 0;
  const standalone = !loading && !falhou && value !== "" && !known;

  return (
    <>
      <Select value={known ? value : ""} onValueChange={onChoose} disabled={loading || falhou || noStages}>
        <SelectTrigger aria-label={t("Value")} aria-invalid={standalone}>
          <SelectValue placeholder={loading ? t("Loading stages…") : t("Choose the stage")} />
        </SelectTrigger>
        <SelectContent>
          {pipelines.map((pipeline) => (
            <SelectGroup key={pipeline.id}>
              <SelectLabel>{pipeline.nome}</SelectLabel>
              {pipeline.etapas.map((stage) => (
                <SelectItem key={stage.stageId} value={stage.stageId}>
                  {nomeDaEtapa(stage)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {falhou && (
        <p className="text-xs text-warning-fg" data-testid="regra-etapas-indisponiveis">
          {t("I couldn't load the stages right now. What was chosen is still saved — reload the page to choose another one.")}
        </p>
      )}
      {noStages && (
        <p className="text-xs text-error-fg">
          {t("No active stage found — create the pipeline before using this rule.")}
        </p>
      )}
      {standalone && (
        <p className="text-xs text-warning-fg" data-testid="regra-etapa-solta">
          {temFormaDeId(value)
            ? t("The chosen stage is no longer in the list of active stages — it was archived or deleted. Choose another one.")
            : `“${value}” ${t("was typed by hand and isn't a pipeline stage. Choose the stage from the list — as it stands, this rule never decides anything.")}`}
        </p>
      )}
    </>
  );
}
