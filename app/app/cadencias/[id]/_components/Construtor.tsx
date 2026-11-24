"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCadencia } from "@/hooks/cadencias/useCadencias";
import { useT } from "@/hooks/i18n/useT";
import {
  atualizarPasso,
  duplicarPasso,
  encontrarPasso,
  haEmailAntes,
  inserirPasso,
  numerarPassos,
  passoVazio,
  removerPasso,
  validarPassos,
} from "@/lib/cadencias/arvore";
import { problemasParaAtivar } from "@/lib/cadencias/ativacao";
import { Atividade } from "./Atividade";
import type { Cadencia } from "@/lib/cadencias/tipos";
import { ArrowLeft, Pause, Play } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { AbaConfiguracoes } from "./AbaConfiguracoes";
import { CanvasDoFluxo } from "./CanvasDoFluxo";
import { PainelDoPasso } from "./PainelDoPasso";

type Tab = "fluxo" | "configuracoes" | "atividade";

export function Construtor({ id }: { id: string }) {
  const t = useT();
  const { cadencia: cadence, salvar: save, carregando: loading, mudandoStatus: changingStatus } = useCadencia(id);
  const [tab, setTab] = useState<Tab>("fluxo");
  const [selected, setSelected] = useState<string | null>(null);

  const stepNumbers = useMemo(() => numerarPassos(cadence?.passos ?? []), [cadence?.passos]);
  const errors = useMemo(
    () => validarPassos(cadence?.passos ?? []) as Map<string, string[]>,
    [cadence?.passos],
  );

  if (loading) {
    return <Skeleton className="m-6 h-[600px]" />;
  }
  if (!cadence) {
    return (
      <Card className="m-6 p-8 text-center">
        <p className="text-sm text-text-muted">{t("Sequence not found.")}</p>
        <Button asChild variant="outline" className="mt-3">
          <Link href="/app/cadencias">{t("Back to sequences")}</Link>
        </Button>
      </Card>
    );
  }

  const active = cadence.status === "ativa";
  // Pause a live cadence before editing it on the canvas. Changing a step while a
  // lead is partway through requires backend handling (a new version).
  const readOnly = active || changingStatus;
  const openStep = selected ? encontrarPasso(cadence.passos, selected) : null;
  const change = (patch: Partial<Cadencia>) => save({ ...cadence, ...patch });

  const activate = async () => {
    const generalIssues = problemasParaAtivar(cadence, t);
    if (generalIssues.length > 0 || errors.size > 0) {
      const firstIssue = generalIssues[0] ?? t("Some steps have problems — they are marked in red.");
      toast.error(firstIssue);
      if (generalIssues.length === 0) setTab("fluxo");
      return;
    }
    const saved = await change({ status: "ativa" });
    if (!saved) return;
    setSelected(null);
    toast.success(t("Sequence activated."));
  };

  const tabs: { id: Tab; rotulo: string }[] = [
    { id: "fluxo", rotulo: t("Flow") },
    { id: "configuracoes", rotulo: t("Settings") },
    { id: "atividade", rotulo: t("Enrollments and activity") },
  ];

  return (
    // Match the viewport height minus the app bar. Only the canvas scrolls, so
    // zoom controls and tabs stay visible, as in the HubSpot builder.
    <div
      className="flex h-[calc(100dvh-8rem)] min-h-[560px] flex-col overflow-hidden rounded-md border border-border"
      data-testid="construtor-cadencia"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2.5 text-text">
        <Link
          href="/app/cadencias"
          className="flex items-center gap-1.5 text-sm font-medium text-text-muted hover:text-text"
        >
          <ArrowLeft size={16} aria-hidden /> {t("Sequences")}
        </Link>
        <span className="text-border" aria-hidden>
          /
        </span>
        <input
          aria-label={t("Sequence name")}
          value={cadence.nome}
          disabled={readOnly}
          onChange={(e) => change({ nome: e.target.value })}
          className="min-w-40 flex-1 rounded-sm bg-transparent px-1.5 py-1 text-sm font-semibold outline-hidden hover:bg-surface-elevated focus:bg-surface-elevated"
          data-testid="nome-cadencia"
        />
        <span className="text-xs text-text-muted">
          {t("The sequence is")}{" "}
          <strong className={cn(active ? "text-success" : "text-text")}>
            {active ? t("ACTIVE") : cadence.status === "pausada" ? t("PAUSED") : t("INACTIVE")}
          </strong>
        </span>
        {active ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={changingStatus}
            onClick={async () => {
              if (!(await change({ status: "pausada" }))) return;
              toast(t("Sequence paused. No new email goes out until you activate it again."));
            }}
          >
            <Pause size={14} aria-hidden className="mr-1.5" /> {t("Pause")}
          </Button>
        ) : (
          <Button size="sm" disabled={changingStatus} onClick={activate} data-testid="ativar-cadencia">
            <Play size={14} aria-hidden className="mr-1.5" /> {t("Review and activate")}
          </Button>
        )}
      </header>

      <nav className="flex items-center justify-center gap-1 border-b border-border bg-surface" role="tablist">
        {tabs.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={tab === a.id}
            onClick={() => setTab(a.id)}
            className={cn(
              "border-b-2 px-5 py-3 text-sm font-medium transition-colors",
              tab === a.id
                ? "border-accent text-text"
                : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {a.rotulo}
          </button>
        ))}
      </nav>

      {active && tab !== "atividade" && (
        <div className="border-b border-warning/30 bg-warning-bg px-4 py-2 text-center text-xs text-warning-fg">
          {t("The sequence is live. To edit the steps or settings, pause it first.")}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {tab === "fluxo" && (
          <>
            <CanvasDoFluxo
              passos={cadence.passos}
              configuracao={cadence.configuracao}
              numeros={stepNumbers}
              erros={errors}
              selecionado={selected}
              somenteLeitura={readOnly}
              onSelecionar={setSelected}
              onAbrirConfiguracoes={() => setTab("configuracoes")}
              onInserir={(insertionPoint, stepType) => {
                const newStep = passoVazio(stepType);
                change({ passos: inserirPasso(cadence.passos, insertionPoint, newStep) });
                setSelected(newStep.id);
              }}
              onDuplicar={(pid) => change({ passos: duplicarPasso(cadence.passos, pid) })}
              onExcluir={(pid) => {
                change({ passos: removerPasso(cadence.passos, pid) });
                if (selected === pid) setSelected(null);
              }}
            />
            {openStep && (
              <PainelDoPasso
                key={openStep.id}
                passo={openStep}
                numero={stepNumbers.get(openStep.id) ?? 0}
                erros={errors.get(openStep.id) ?? []}
                podeResponderNaMesmaConversa={haEmailAntes(cadence.passos, openStep.id)}
                somenteLeitura={readOnly}
                onMudar={(p) => change({ passos: atualizarPasso(cadence.passos, p.id, p) })}
                onExcluir={() => {
                  change({ passos: removerPasso(cadence.passos, openStep.id) });
                  setSelected(null);
                }}
                onFechar={() => setSelected(null)}
              />
            )}
          </>
        )}
        {tab === "configuracoes" && (
          <div className="flex-1">
            <AbaConfiguracoes
              configuracao={cadence.configuracao}
              somenteLeitura={readOnly}
              onMudar={(settings) => change({ configuracao: settings })}
            />
          </div>
        )}
        {tab === "atividade" && <Atividade id={id} ativa={active} />}
      </div>
    </div>
  );
}
