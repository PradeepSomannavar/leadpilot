"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
type Deal = { id: string; title: string; status: string };
type Enrollment = { id: string; status: string; motivo_parada: string | null; emails_enviados: number; aberturas: number; rastreio_consentido: boolean; ultimo_erro: string | null; created_at: string; proximo_em: string; crm_leads: { title: string } | null };
type EventRow = { id: string; enrollment_id: string; tipo: string; passo_id: string | null; created_at: string };
type Page<T> = { data: T[]; meta: { cursor: string | null } };
const EVENT_LABELS: Record<string, string> = { inscrito: "Enrollment created.", email_enviado: "Email sent", aberto: "Open recorded", tarefa_criada: "Task created", parada: "Enrollment stopped", concluida: "Enrollment completed", descadastrou: "Recipient unsubscribed", limite_diario_atingido: "Daily limit reached", email_falhou: "Step failed", reinscrito: "New enrollment", clicado: "Click recorded", ramo_sim: "Branch: yes", ramo_nao: "Branch: no" };
export function Atividade({ id, ativa: active }: { id: string; ativa: boolean }) {
  const t = useT();
  const locale = useTagDeIdioma();
  const formatTimestamp = (value: string) => new Date(value).toLocaleString(locale);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [historyEnrollmentId, setHistoryEnrollmentId] = useState<string | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [eventCursor, setEventCursor] = useState<string | null>(null);
  const [eventsError, setEventsError] = useState(false);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const historyRequestVersion = useRef(0);
  const [rows, setRows] = useState<Enrollment[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [leadId, setLeadId] = useState("");
  const [trackingAllowed, setTrackingAllowed] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50`);
      if (!res.ok) throw new Error();
      const body = await res.json() as Page<Enrollment>;
      setRows(body.data); setCursor(body.meta.cursor); setError(false); setLoadMoreError(false);
    } catch { setError(true); }
  }, [id]);
  useEffect(() => {
    let live = true;
    void fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50`).then(async (res) => {
      if (!res.ok) throw new Error();
      const body = await res.json() as Page<Enrollment>;
      if (live) { setRows(body.data); setCursor(body.meta.cursor); setError(false); setLoadMoreError(false); }
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [id]);
  async function loadMoreEnrollments() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50&cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error();
      const body = await res.json() as Page<Enrollment>;
      setRows((current) => [...current, ...body.data.filter((l) => !current.some((a) => a.id === l.id))]);
      setCursor(body.meta.cursor); setLoadMoreError(false);
    } catch { setLoadMoreError(true); }
    finally { setLoadingMore(false); }
  }
  async function loadEvents(enrollmentId: string, after?: string) {
    const revision = ++historyRequestVersion.current;
    setHistoryEnrollmentId(enrollmentId); setLoadingEvents(true);
    if (!after) { setEvents([]); setEventCursor(null); }
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/eventos?enrollment_id=${encodeURIComponent(enrollmentId)}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`);
      if (!res.ok) throw new Error();
      const body = await res.json() as Page<EventRow>;
      if (revision !== historyRequestVersion.current) return;
      setEvents((currentEvents) => after ? [...currentEvents, ...body.data.filter((e) => !currentEvents.some((a) => a.id === e.id))] : body.data);
      setEventCursor(body.meta.cursor); setEventsError(false);
    } catch { if (revision === historyRequestVersion.current) setEventsError(true); }
    finally { if (revision === historyRequestVersion.current) setLoadingEvents(false); }
  }
  async function search() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/cadencias/negocios?q=${encodeURIComponent(searchTerm)}`);
      if (!res.ok) throw new Error();
      const body = await res.json() as { data: Deal[] };
      setDeals(body.data); setLeadId("");
    } catch { toast.error(t("We couldn't search the deals.")); }
    finally { setBusy(false); }
  }
  async function enroll() {
    if (!leadId) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lead_id: leadId, rastreio_consentido: trackingAllowed }) });
      if (!res.ok) { const body = await res.json() as { error?: { message?: string } }; toast.error(body.error?.message ?? t("We couldn't enroll the deal.")); return; }
      setLeadId(""); setTrackingAllowed(false); await load(); toast.success(t("Enrollment created."));
    } catch { toast.error(t("We couldn't enroll the deal.")); }
    finally { setBusy(false); }
  }
  async function removeEnrollment(enrollmentId: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes/${enrollmentId}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await load();
    } catch { toast.error(t("We couldn't remove the enrollment.")); }
    finally { setBusy(false); }
  }
  return <div className="w-full space-y-5 overflow-y-auto p-6">
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">{t("Enroll deal")}</h2>
      {!active && <p className="text-sm text-text-muted">{t("Activate the sequence to accept new enrollments.")}</p>}
      <div className="flex gap-2"><Input aria-label={t("Search deal by title")} value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /><Button variant="outline" onClick={() => void search()} disabled={busy}>{t("Search")}</Button></div>
      <Label htmlFor="negocio-cadencia">{t("Deal")}</Label>
      <select id="negocio-cadencia" value={leadId} onChange={(e) => setLeadId(e.target.value)} className="w-full rounded-md border border-border bg-surface p-2"><option value="">{t("Select a deal")}</option>{deals.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={trackingAllowed} onChange={(e) => setTrackingAllowed(e.target.checked)} /><span>{t("The recipient authorized open tracking. Without this permission, emails don't include a pixel and open branches don't receive a signal.")}</span></label>
      <Button disabled={!active || !leadId || busy} onClick={() => void enroll()}>{t("Enroll")}</Button>
    </Card>
    <div className="flex items-center justify-between"><h2 className="font-semibold">{t("Enrollments and activity")}</h2><Button variant="outline" disabled={busy} onClick={() => void load()}>{t("Refresh")}</Button></div>
    {error ? <p role="alert">{t("We couldn't load the enrollments.")}</p> : rows.length === 0 ? <p className="text-sm text-text-muted">{t("No enrollments in this sequence.")}</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{[t("Deal"), t("Status"), t("Sent"), t("Opens"), t("Next step"), t("Actions")].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{rows.map((l) => <tr key={l.id} className="border-t border-border"><td className="p-2">{l.crm_leads?.title ?? t("Deal unavailable")}</td><td className="p-2">{t(l.status)}{l.motivo_parada && <span className="block text-xs text-text-muted">{t(l.motivo_parada)}</span>}{l.ultimo_erro && <span className="block max-w-sm text-xs text-destructive">{t(l.ultimo_erro === "cadencia_delivery_unconfirmed" ? "The provider may have accepted this email. Sending wasn't confirmed and the enrollment stopped to avoid a duplicate. Check the provider before starting another send." : "The step failed. Check the settings before continuing.")}</span>}</td><td className="p-2 tabular-nums">{l.emails_enviados}</td><td className="p-2 tabular-nums">{l.rastreio_consentido ? l.aberturas : t("No permission")}</td><td className="p-2">{l.status === "ativa" ? <time dateTime={l.proximo_em}>{formatTimestamp(l.proximo_em)}</time> : "—"}</td><td className="space-x-2 p-2"><Button variant="outline" size="sm" onClick={() => void loadEvents(l.id)}>{t("View history")}</Button>{l.status === "ativa" && <Button variant="outline" size="sm" disabled={busy} onClick={() => void removeEnrollment(l.id)}>{t("Remove")}</Button>}</td></tr>)}</tbody></table></div>}
    {loadMoreError && <p role="alert">{t("We couldn't load more enrollments.")}</p>}
    {cursor && <Button variant="outline" disabled={loadingMore} onClick={() => void loadMoreEnrollments()}>{t("Load more enrollments")}</Button>}
    {historyEnrollmentId && <Card className="space-y-3 p-4" aria-label={t("Enrollment history")}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">{t("Enrollment history")}</h3><Button variant="ghost" onClick={() => { ++historyRequestVersion.current; setHistoryEnrollmentId(null); }}>{t("Close")}</Button></div>
      {eventsError && <p role="alert">{t("We couldn't load the events.")}</p>}
      {events.length === 0 && !loadingEvents && !eventsError && <p>{t("No events in this enrollment.")}</p>}
      <ol className="space-y-2">{events.map((e) => <li key={e.id} className="flex flex-wrap gap-x-3 text-sm"><time dateTime={e.created_at}>{formatTimestamp(e.created_at)}</time><span>{t(EVENT_LABELS[e.tipo] ?? e.tipo)}</span></li>)}</ol>
      {eventsError && <Button variant="outline" disabled={loadingEvents} onClick={() => void loadEvents(historyEnrollmentId, eventCursor ?? undefined)}>{t("Try again")}</Button>}
      {eventCursor && !eventsError && <Button variant="outline" disabled={loadingEvents} onClick={() => void loadEvents(historyEnrollmentId, eventCursor)}>{t("Load more events")}</Button>}
      {loadingEvents && <p role="status">{t("Loading history…")}</p>}
    </Card>}
    <p className="text-xs text-text-muted">{t("Opens may include automatic fetches by the provider. This module doesn't measure clicks, replies or bounces.")}</p>
  </div>;
}
