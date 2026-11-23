"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

interface Case {
  id: string; router_id: string; conversation_id: string | null; modo: string;
  context_message_count: number; origem: string; motivo_reserva: string | null;
  intent_jev: string | null; intent_tradicional: string | null; intent_final: string | null;
  agent_id_final: string | null; agent_id_esperado: string | null;
  modelo_jev: string | null; destino_jev: string | null; destino_tradicional: string | null;
  concordou_destino: boolean | null; revisao: string | null;
  custo_jev_cents: number | null; custo_tradicional_cents: number | null;
  custo_incompleto: boolean; tempo_total_ms: number; created_at: string;
}

interface Result {
  casos: Case[];
  roteadores: Array<{ id: string; name: string }>;
  membros: Array<{ router_id: string; agent_id: string; intent_name: string }>;
  pode_revisar: boolean;
  resumo: {
    total: number; limite_amostra: number; periodo_dias: number; sem_reserva: number; reservas: number;
    motivos_reserva: Record<string, number>; custo_total_cents: number; custos_incompletos: number;
    mediana_ms: number | null; p95_ms: number | null; comparacoes_destino: number;
    concordancias_destino: number; comparacoes_intencao: number; concordancias_intencao: number;
    revisados: number; corretos_revisados: number;
  };
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
function modeName(mode: string, t: (text: string) => string): string {
  if (mode === "tradicional_comparacao") return t("Usual AI decides; Jev observes");
  if (mode === "jev_comparacao") return t("Jev decides; comparison active");
  if (mode === "jev_sob_demanda") return t("Jev; on-demand fallback");
  return mode;
}

function reservationReason(reason: string, t: (text: string) => string): string {
  if (reason === "falha_jev") return t("Jev didn't respond");
  if (reason === "baixa_confianca") return t("Confidence below the minimum");
  if (reason === "sem_intencao") return t("No intent identified");
  if (reason === "intencao_invalida") return t("Intent outside the router");
  return reason;
}

export function RoteamentoResultados() {
  const t = useT();
  const language = useTagDeIdioma();
  const [days, setDays] = useState("30");
  const [mode, setMode] = useState("");
  const [routerId, setRouterId] = useState("");
  const [model, setModel] = useState("");
  const [context, setContext] = useState("");
  const [reportData, setReportData] = useState<Result | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ dias: days });
    if (mode) q.set("modo", mode);
    if (routerId) q.set("router_id", routerId);
    if (model) q.set("modelo", model);
    if (context !== "") q.set("contexto", context);
    try {
      const r = await fetch(`/api/v1/ai/routing-results?${q}`);
      const j = await r.json() as { data?: Result; error?: { message?: string } };
      if (!r.ok || !j.data) throw new Error(j.error?.message ?? t("We couldn't load the routing."));
      setReportData(j.data); setViewError(null);
    } catch (e) { setViewError(e instanceof Error ? e.message : t("We couldn't load the routing.")); }
  }, [days, mode, routerId, model, context, t]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  async function reviewRun(caseRow: Case, review: "correto" | "incorreto" | null, expected: string | null) {
    setIsSaving(caseRow.id);
    try {
      const r = await fetch(`/api/v1/ai/routing-results/${caseRow.id}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ revisao: review, agent_id_esperado: expected }),
      });
      const j = await r.json() as { error?: { message?: string } };
      if (!r.ok) throw new Error(j.error?.message ?? t("We couldn't save the review."));
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : t("We couldn't save the review.")); }
    finally { setIsSaving(null); }
  }

  const r = reportData?.resumo;
  const models = [...new Set(reportData?.casos.map((c) => c.modelo_jev).filter((v): v is string => !!v) ?? [])];
  const routers = reportData?.roteadores ?? [];
  const percentage = (a: number, b: number) => b ? `${Math.round(100 * a / b)}% (${a}/${b})` : t("No pairs");
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 p-6" data-testid="resultados-roteamento">
      <header>
        <div className="mb-2 flex gap-3 text-sm"><Link href="/app/ai/runs" className="underline">{t("Runs")}</Link><span aria-current="page" className="font-medium">{t("Routing")}</span></div>
        <h1 className="text-2xl font-semibold">{t("Routing results")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("Compare the modes and review real decisions. Agreement between AIs isn't proof of being right.")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("The window is your usual AI's. Jev receives only the current message.")}</p>
      </header>
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-xs">{t("Period")}
          <select className="mt-1 block w-full rounded-md border bg-background p-2" value={days} onChange={(e) => setDays(e.target.value)}>
            {[7,30,90].map((n) => <option key={n} value={n}>{n} {t("days")}</option>)}
          </select>
        </label>
        <label className="text-xs">{t("Mode")}
          <select className="mt-1 block w-full rounded-md border bg-background p-2" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">{t("All")}</option>{["tradicional_comparacao", "jev_comparacao", "jev_sob_demanda"].map((v) => <option key={v} value={v}>{modeName(v, t)}</option>)}
          </select>
        </label>
        <label className="text-xs">{t("Router")}
          <select className="mt-1 block w-full rounded-md border bg-background p-2" value={routerId} onChange={(e) => setRouterId(e.target.value)}>
            <option value="">{t("All")}</option>{routers.map((router) => <option key={router.id} value={router.id}>{router.name}</option>)}
          </select>
        </label>
        <label className="text-xs">{t("Jev model")}
          <select className="mt-1 block w-full rounded-md border bg-background p-2" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">{t("All")}</option>{models.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <div><Label htmlFor="filtro-contexto" className="text-xs">{t("Previous messages")}</Label>
          <Input id="filtro-contexto" type="number" min={0} max={16} value={context} onChange={(e) => setContext(e.target.value)} placeholder={t("All")} className="mt-1" />
        </div>
      </Card>
      {viewError && <Card className="p-4 text-sm text-destructive">{viewError} <Button size="sm" variant="outline" onClick={() => void load()}>{t("Try again")}</Button></Card>}
      {!reportData && !viewError && <p className="text-sm text-muted-foreground">{t("Loading…")}</p>}
      {r && <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-4"><p className="text-xs text-muted-foreground">{t("Decisions examined")}</p><p className="text-xl font-semibold">{r.total}</p><p className="text-xs text-muted-foreground">{t("Up to 500 recent cases by the filters.")}</p></Card>
          <Card className="p-4"><p className="text-xs text-muted-foreground">{t("Jev without fallback")}</p><p className="text-xl font-semibold">{r.sem_reserva}</p><p className="text-xs text-muted-foreground">{t("Fallback triggered")}: {r.reservas}</p></Card>
          <Card className="p-4"><p className="text-xs text-muted-foreground">{t("Known cost")}</p><p className="text-xl font-semibold">{money.format(r.custo_total_cents / 100)}</p><p className="text-xs text-muted-foreground">{r.custos_incompletos ? `${r.custos_incompletos} ${t("cases without full pricing")}` : t("Jev and fallback included")}</p></Card>
          <Card className="p-4"><p className="text-xs text-muted-foreground">{t("Total routing time")}</p><p className="text-xl font-semibold">{r.mediana_ms ?? "—"} ms</p><p className="text-xs text-muted-foreground">p95: {r.p95_ms ?? "—"} ms</p></Card>
        </div>
        <Card className="space-y-1 p-4 text-sm">
          <p>{t("Destination agreement")}: <strong>{percentage(r.concordancias_destino, r.comparacoes_destino)}</strong> · {t("intent")}: <strong>{percentage(r.concordancias_intencao, r.comparacoes_intencao)}</strong></p>
          <p>{t("Accuracy reviewed by a person")}: <strong>{percentage(r.corretos_revisados, r.revisados)}</strong></p>
          <p className="text-xs text-muted-foreground">{t("Agreement uses only the comparison modes. On-demand fallbacks don't form a general comparison sample.")}</p>
          {r.reservas > 0 && <p className="text-xs text-muted-foreground">{t("Fallback reasons")}: {Object.entries(r.motivos_reserva).filter(([,n]) => n > 0).map(([m,n]) => `${reservationReason(m, t)}: ${n}`).join(" · ")}</p>}
        </Card>
      </>}
      {reportData && (reportData.casos.length ? <div className="space-y-2">
        {reportData.casos.map((c) => <Card key={c.id} className="space-y-2 p-4 text-sm" data-testid={`roteamento-${c.id}`}>
          <div className="flex flex-wrap justify-between gap-2"><strong>{modeName(c.modo, t)}</strong><span className="text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString(language)} · {c.tempo_total_ms} ms</span></div>
          <p>{t("Final choice")}: {c.intent_final ?? t("No intent")} · {t("Source")}: {c.origem === "reserva" ? t("Usual AI fallback") : c.origem === "jev" ? "Jev" : t("Usual AI")}{c.motivo_reserva ? ` · ${reservationReason(c.motivo_reserva, t)}` : ""}</p>
          <p className="text-xs text-muted-foreground">{t("History window")}: {c.context_message_count} · {t("Jev intent")}: {c.intent_jev ?? "—"} · {t("Usual AI intent")}: {c.intent_tradicional ?? "—"}</p>
          <p className="text-xs text-muted-foreground">Jev: {c.custo_jev_cents === null ? "—" : money.format(c.custo_jev_cents / 100)} · {t("Usual AI")}: {c.custo_tradicional_cents === null ? "—" : money.format(c.custo_tradicional_cents / 100)}{c.custo_incompleto ? ` · ${t("incomplete cost")}` : ""}</p>
          <div className="flex flex-wrap items-center gap-2">
            {c.conversation_id && <Link className="text-xs underline" href={`/app/inbox?id=${c.conversation_id}`}>{t("Open conversation")}</Link>}
            {reportData.pode_revisar && <><label className="text-xs" htmlFor={`revisao-${c.id}`}>{t("Review")}</label>
              <select id={`revisao-${c.id}`} className="rounded-md border bg-background p-1 text-xs" value={c.revisao ?? ""} disabled={isSaving === c.id}
                onChange={(e) => void reviewRun(c, e.target.value ? e.target.value as "correto" | "incorreto" : null, null)}>
                <option value="">{t("Not reviewed")}</option><option value="correto">{t("Correct")}</option><option value="incorreto">{t("Incorrect")}</option>
              </select>
              {c.revisao === "incorreto" && <select aria-label={t("Expected agent")} className="rounded-md border bg-background p-1 text-xs" value={c.agent_id_esperado ?? ""} disabled={isSaving === c.id}
                onChange={(e) => void reviewRun(c, "incorreto", e.target.value || null)}>
                <option value="">{t("Choose expected agent")}</option>
                {reportData.membros.filter((m) => m.router_id === c.router_id).map((m) => <option key={`${m.agent_id}-${m.intent_name}`} value={m.agent_id}>{m.intent_name}</option>)}
              </select>}
            </>}
          </div>
        </Card>)}
      </div> : <Card className="p-6 text-sm text-muted-foreground">{t("No routing decisions with these filters yet.")}</Card>)}
    </div>
  );
}
