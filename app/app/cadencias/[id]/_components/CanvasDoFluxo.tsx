"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/hooks/i18n/useT";
import type { IdDaLista, PontoDeInsercao } from "@/lib/cadencias/arvore";
import type { ConfiguracaoDaCadencia, Passo, TipoDePasso } from "@/lib/cadencias/tipos";
import {
  ArrowsOutSimple,
  CaretDown,
  Copy,
  Flag,
  Lightning,
  Minus,
  PencilSimple,
  Plus,
  StopCircle,
  Trash,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { ORDEM_DOS_TIPOS, VISUAL_DO_PASSO, resumirPasso } from "../../_components/visuais";

interface Props {
  configuracao: ConfiguracaoDaCadencia;
  numeros: Map<string, number>;
  erros: Map<string, string[]>;
  selecionado: string | null;
  somenteLeitura: boolean;
  onSelecionar: (id: string) => void;
  onInserir: (insertionPoint: PontoDeInsercao, stepType: TipoDePasso) => void;
  onDuplicar: (id: string) => void;
  onExcluir: (id: string) => void;
  onAbrirConfiguracoes: () => void;
}

const ZOOMS = [0.5, 0.75, 0.9, 1, 1.1, 1.25];

/** The cadence flow runs from top to bottom, like the HubSpot builder. */
export function CanvasDoFluxo({ passos: steps, ...props }: Props & { passos: Passo[] }) {
  const t = useT();
  const [zoomIdx, setZoomIdx] = useState(3);
  const zoom = ZOOMS[zoomIdx] ?? 1;

  return (
    <div className="relative flex-1 overflow-hidden">
      <div className="absolute left-4 top-4 z-10 flex flex-col items-center gap-1">
        <Button
          size="icon"
          variant="secondary"
          aria-label={t("Zoom in")}
          onClick={() => setZoomIdx((i) => Math.min(i + 1, ZOOMS.length - 1))}
          disabled={zoomIdx === ZOOMS.length - 1}
        >
          <Plus size={16} aria-hidden />
        </Button>
        <Button
          size="icon"
          variant="secondary"
          aria-label={t("Zoom out")}
          onClick={() => setZoomIdx((i) => Math.max(i - 1, 0))}
          disabled={zoomIdx === 0}
        >
          <Minus size={16} aria-hidden />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t("Original size")}
          onClick={() => setZoomIdx(3)}
        >
          <ArrowsOutSimple size={16} aria-hidden />
        </Button>
        <span className="text-xs tabular-nums text-text-muted" data-testid="zoom-cadencia">
          {Math.round(zoom * 100)}%
        </span>
      </div>

      <div
        className="h-full overflow-auto bg-bg bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-[length:20px_20px]"
        data-testid="canvas-cadencia"
      >
        <div
          className="mx-auto flex w-max min-w-full flex-col items-center px-16 pb-24 pt-8"
          style={{ zoom }}
        >
          <TriggerCard
            configuracao={props.configuracao}
            onClick={props.onAbrirConfiguracoes}
          />
          <StepList lista="raiz" passos={steps} {...props} />
          {/* If the flow ends in a branch, each side already shows its own endpoint:
              a third "end" below both columns would not belong to either path. */}
          {steps.at(-1)?.tipo !== "ramo" && (
            <EndCard configuracao={props.configuracao} onClick={props.onAbrirConfiguracoes} />
          )}
        </div>
      </div>
    </div>
  );
}

function StepList({
  lista: listId,
  passos: steps,
  ...props
}: Props & { lista: IdDaLista; passos: Passo[] }) {
  return (
    <>
      <Connector ponto={{ lista: listId, indice: 0 }} {...props} />
      {steps.map((step, i) => (
        <div key={step.id} className="flex flex-col items-center">
          <StepCard passo={step} {...props} />
          {step.tipo === "ramo" ? (
            <OpenBranch ramo={step} {...props} />
          ) : (
            <Connector ponto={{ lista: listId, indice: i + 1 }} {...props} />
          )}
        </div>
      ))}
    </>
  );
}

function OpenBranch({ ramo: branch, ...props }: Props & { ramo: Extract<Passo, { tipo: "ramo" }> }) {
  const t = useT();
  const sides = [
    { lado: "sim" as const, rotulo: t("Yes"), passos: branch.sim, cor: "bg-success text-white" },
    { lado: "nao" as const, rotulo: t("No"), passos: branch.nao, cor: "bg-error text-white" },
  ];
  return (
    <div className="flex flex-col items-center">
      <div className="h-5 w-px bg-border-strong" aria-hidden />
      <div className="grid w-max grid-cols-2 gap-8" data-testid={`ramo-${branch.id}`}>
        {sides.map(({ lado: side, rotulo: label, passos: steps, cor: color }, i) => (
          <div key={side} className="relative flex flex-col items-center">
            {/* Half of the horizontal line: the halves meet in the middle of the gap
                between columns, so the line still joins up when widths differ
                (a side containing a nested branch is wider). */}
            <div
              aria-hidden
              className={cn(
                "absolute top-0 h-px bg-border-strong",
                i === 0 ? "left-1/2 -right-4" : "-left-4 right-1/2",
              )}
            />
            <div className="h-4 w-px bg-border-strong" aria-hidden />
            <span
              className={cn("rounded-sm px-2 py-0.5 text-xs font-semibold shadow-xs", color)}
              data-testid={`ramo-${branch.id}-${side}`}
            >
              {label}
            </span>
            <StepList lista={`${branch.id}:${side}`} passos={steps} {...props} />
            <span className="flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-text-muted">
              <Flag size={12} aria-hidden /> {t("End of this path")}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Connector({
  ponto: insertionPoint,
  somenteLeitura: readOnly,
  onInserir: onInsert,
}: Pick<Props, "somenteLeitura" | "onInserir"> & { ponto: PontoDeInsercao }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-center">
      <div className="h-4 w-px bg-border-strong" aria-hidden />
      {readOnly ? (
        <div className="h-2 w-2 rounded-full bg-border-strong" aria-hidden />
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("Add step here")}
              data-testid={`inserir-${insertionPoint.lista}-${insertionPoint.indice}`}
              className="group flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500 sm:h-6 sm:w-6"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-border-strong bg-surface text-text-muted shadow-xs transition group-hover:scale-110 group-hover:border-accent group-hover:text-accent">
                <Plus size={12} weight="bold" aria-hidden />
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-1" align="center">
            <p className="px-2 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-text-muted">
              {t("Add step")}
            </p>
            {ORDEM_DOS_TIPOS.map((stepType) => {
              const v = VISUAL_DO_PASSO[stepType];
              const Icon = v.icon;
              return (
                <button
                  key={stepType}
                  type="button"
                  data-testid={`opcao-${stepType}`}
                  className="flex w-full items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-accent-soft"
                  onClick={() => {
                    onInsert(insertionPoint, stepType);
                    setOpen(false);
                  }}
                >
                  <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md", v.chip)}>
                    <Icon size={16} aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-text">{t(v.rotulo)}</span>
                    <span className="block text-xs text-text-muted">{t(v.descricao)}</span>
                  </span>
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      )}
      <div className="h-4 w-px bg-border-strong" aria-hidden />
    </div>
  );
}

function StepCard({
  passo: step,
  numeros: stepNumbers,
  erros: errors,
  selecionado: selected,
  somenteLeitura: readOnly,
  onSelecionar: onSelect,
  onDuplicar: onDuplicate,
  onExcluir: onDelete,
}: Props & { passo: Passo }) {
  const t = useT();
  const v = VISUAL_DO_PASSO[step.tipo];
  const Icon = v.icon;
  const issues = errors.get(step.id) ?? [];
  const n = stepNumbers.get(step.id) ?? 0;

  return (
    <div
      className={cn(
        "w-72 overflow-hidden rounded-md border border-border bg-surface shadow-sm transition-shadow hover:shadow-md",
        selected === step.id && "ring-2 ring-accent-500 ring-offset-2 ring-offset-bg",
        issues.length > 0 && "border-error",
      )}
      data-testid={`passo-${step.id}`}
    >
      <div className={cn("flex items-center gap-2 border-b px-3 py-1.5 text-xs font-semibold", v.cabecalho)}>
        <Icon size={14} aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {n}. {t(v.rotulo)}
        </span>
        {!readOnly && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-0.5 rounded-sm px-1 underline-offset-2 hover:underline"
                data-testid={`acoes-${step.id}`}
              >
                {t("Actions")} <CaretDown size={10} aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onSelect(step.id)}>
                <PencilSimple size={14} aria-hidden className="mr-2" /> {t("Edit")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onDuplicate(step.id)}>
                <Copy size={14} aria-hidden className="mr-2" /> {t("Duplicate")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-error-fg focus:text-error-fg"
                onSelect={() => onDelete(step.id)}
              >
                <Trash size={14} aria-hidden className="mr-2" /> {t("Delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <button
        type="button"
        onClick={() => onSelect(step.id)}
        className="block w-full px-3 py-3 text-center text-sm text-text hover:bg-surface-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500"
      >
        <span className="line-clamp-3 break-words">{highlightVariables(resumirPasso(step, t))}</span>
        {step.tipo === "email" && step.corpo.trim() && (
          <span className="mt-1 line-clamp-2 block text-xs text-text-muted">
            {highlightVariables(step.corpo.replace(/\s+/g, " ").trim())}
          </span>
        )}
      </button>
      {issues.length > 0 && (
        <p className="border-t border-error/30 bg-error-bg px-3 py-1.5 text-xs text-error-fg">
          {t(issues[0] ?? "")}
        </p>
      )}
    </div>
  );
}

/** Render `{{primeiro_nome}}` as a tag so variables stand out on the card. */
function highlightVariables(text: string) {
  return text.split(/(\{\{\s*[a-z_]+\s*\}\})/g).map((part, i) =>
    /^\{\{/.test(part) ? (
      <span key={i} className="rounded-sm bg-accent-soft px-1 font-mono text-[0.85em] text-accent">
        {part.replace(/[{}\s]/g, "")}
      </span>
    ) : (
      part
    ),
  );
}

function TriggerCard({
  configuracao: settings,
  onClick,
}: {
  configuracao: ConfiguracaoDaCadencia;
  onClick: () => void;
}) {
  const t = useT();
  const tag = settings.tagDoSegmento.trim();
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-80 overflow-hidden rounded-md border border-border bg-surface text-left shadow-sm transition-shadow hover:shadow-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500"
      data-testid="gatilho-cadencia"
    >
      <div className="flex items-center gap-2 border-b border-border bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-text">
        <Lightning size={14} weight="fill" aria-hidden className="text-accent" />
        {t("Enrollment trigger")}
      </div>
      <div className="p-3">
        <div className="rounded-sm border border-dashed border-border px-3 py-2 text-center text-sm">
          {t("Manual enrollment in the Enrollments and activity tab")}
          {tag && <span className="mt-1 block text-xs text-text-muted">{tag}</span>}
        </div>
        <p className="mt-2 text-center text-xs text-text-muted">
          {t("Only deals from this company with an available email.")}
        </p>
      </div>
    </button>
  );
}

function EndCard({
  configuracao: settings,
  onClick,
}: {
  configuracao: ConfiguracaoDaCadencia;
  onClick: () => void;
}) {
  const t = useT();
  const p = settings.paradas;
  const reasons = [
    p.respondeu && t("reply"),
    p.bounce && t("the email bounces"),
    p.descadastro && t("unsubscribes"),
    p.ganhoOuPerdido && t("the card moves to won or lost"),
  ].filter(Boolean) as string[];
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-80 items-start gap-2 rounded-md border border-border bg-surface px-3 py-2 text-left text-xs text-text-muted shadow-xs hover:shadow-sm"
      data-testid="fim-cadencia"
    >
      <StopCircle size={16} aria-hidden className="mt-0.5 shrink-0 text-text-subtle" />
      <span>
        <span className="block font-semibold text-text">{t("End of sequence")}</span>
        {reasons.length > 0 && (
          <>
            {t("Stop early if the lead")} {reasons.join(", ")}.
          </>
        )}
      </span>
    </button>
  );
}
