"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
type Negocio = { id: string; title: string; status: string };
type Inscricao = { id: string; status: string; motivo_parada: string | null; emails_enviados: number; aberturas: number; rastreio_consentido: boolean; ultimo_erro: string | null; created_at: string; proximo_em: string; crm_leads: { title: string } | null };
type Evento = { id: string; enrollment_id: string; tipo: string; passo_id: string | null; created_at: string };
type Pagina<T> = { data: T[]; meta: { cursor: string | null } };
const ROTULOS_EVENTO: Record<string, string> = { inscrito: "Enrollment created.", email_enviado: "Email sent", aberto: "Open recorded", tarefa_criada: "Task created", parada: "Enrollment stopped", concluida: "Enrollment completed", descadastrou: "Recipient unsubscribed", limite_diario_atingido: "Daily limit reached", email_falhou: "Step failed", reinscrito: "New enrollment", clicado: "Click recorded", ramo_sim: "Branch: yes", ramo_nao: "Branch: no" };
export function Atividade({ id, ativa }: { id: string; ativa: boolean }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const instante = (valor: string) => new Date(valor).toLocaleString(idioma);
  const [cursor, setCursor] = useState<string | null>(null);
  const [maisOcupado, setMaisOcupado] = useState(false);
  const [erroMais, setErroMais] = useState(false);
  const [historico, setHistorico] = useState<string | null>(null);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [cursorEventos, setCursorEventos] = useState<string | null>(null);
  const [erroEventos, setErroEventos] = useState(false);
  const [eventosOcupado, setEventosOcupado] = useState(false);
  const consultaHistorico = useRef(0);
  const [linhas, setLinhas] = useState<Inscricao[]>([]);
  const [negocios, setNegocios] = useState<Negocio[]>([]);
  const [termo, setTermo] = useState("");
  const [leadId, setLeadId] = useState("");
  const [consentido, setConsentido] = useState(false);
  const [erro, setErro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50`);
      if (!res.ok) throw new Error();
      const corpo = await res.json() as Pagina<Inscricao>;
      setLinhas(corpo.data); setCursor(corpo.meta.cursor); setErro(false); setErroMais(false);
    } catch { setErro(true); }
  }, [id]);
  useEffect(() => {
    let vivo = true;
    void fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50`).then(async (res) => {
      if (!res.ok) throw new Error();
      const corpo = await res.json() as Pagina<Inscricao>;
      if (vivo) { setLinhas(corpo.data); setCursor(corpo.meta.cursor); setErro(false); setErroMais(false); }
    }).catch(() => { if (vivo) setErro(true); });
    return () => { vivo = false; };
  }, [id]);
  async function maisInscricoes() {
    if (!cursor || maisOcupado) return;
    setMaisOcupado(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes?limit=50&cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error();
      const corpo = await res.json() as Pagina<Inscricao>;
      setLinhas((atual) => [...atual, ...corpo.data.filter((l) => !atual.some((a) => a.id === l.id))]);
      setCursor(corpo.meta.cursor); setErroMais(false);
    } catch { setErroMais(true); }
    finally { setMaisOcupado(false); }
  }
  async function carregarEventos(inscricao: string, depois?: string) {
    const revisao = ++consultaHistorico.current;
    setHistorico(inscricao); setEventosOcupado(true);
    if (!depois) { setEventos([]); setCursorEventos(null); }
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/eventos?enrollment_id=${encodeURIComponent(inscricao)}${depois ? `&cursor=${encodeURIComponent(depois)}` : ""}`);
      if (!res.ok) throw new Error();
      const corpo = await res.json() as Pagina<Evento>;
      if (revisao !== consultaHistorico.current) return;
      setEventos((atuais) => depois ? [...atuais, ...corpo.data.filter((e) => !atuais.some((a) => a.id === e.id))] : corpo.data);
      setCursorEventos(corpo.meta.cursor); setErroEventos(false);
    } catch { if (revisao === consultaHistorico.current) setErroEventos(true); }
    finally { if (revisao === consultaHistorico.current) setEventosOcupado(false); }
  }
  async function buscar() {
    setOcupado(true);
    try {
      const res = await fetch(`/api/v1/cadencias/negocios?q=${encodeURIComponent(termo)}`);
      if (!res.ok) throw new Error();
      const corpo = await res.json() as { data: Negocio[] };
      setNegocios(corpo.data); setLeadId("");
    } catch { toast.error(t("We couldn't search the deals.")); }
    finally { setOcupado(false); }
  }
  async function inscrever() {
    if (!leadId) return;
    setOcupado(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lead_id: leadId, rastreio_consentido: consentido }) });
      if (!res.ok) { const corpo = await res.json() as { error?: { message?: string } }; toast.error(corpo.error?.message ?? t("We couldn't enroll the deal.")); return; }
      setLeadId(""); setConsentido(false); await carregar(); toast.success(t("Enrollment created."));
    } catch { toast.error(t("We couldn't enroll the deal.")); }
    finally { setOcupado(false); }
  }
  async function retirar(inscricaoId: string) {
    setOcupado(true);
    try {
      const res = await fetch(`/api/v1/cadencias/${id}/inscricoes/${inscricaoId}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await carregar();
    } catch { toast.error(t("We couldn't remove the enrollment.")); }
    finally { setOcupado(false); }
  }
  return <div className="w-full space-y-5 overflow-y-auto p-6">
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">{t("Enroll deal")}</h2>
      {!ativa && <p className="text-sm text-text-muted">{t("Activate the sequence to accept new enrollments.")}</p>}
      <div className="flex gap-2"><Input aria-label={t("Search deal by title")} value={termo} onChange={(e) => setTermo(e.target.value)} /><Button variant="outline" onClick={() => void buscar()} disabled={ocupado}>{t("Search")}</Button></div>
      <Label htmlFor="negocio-cadencia">{t("Deal")}</Label>
      <select id="negocio-cadencia" value={leadId} onChange={(e) => setLeadId(e.target.value)} className="w-full rounded-md border border-border bg-surface p-2"><option value="">{t("Select a deal")}</option>{negocios.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consentido} onChange={(e) => setConsentido(e.target.checked)} /><span>{t("The recipient authorized open tracking. Without this permission, emails don't include a pixel and open branches don't receive a signal.")}</span></label>
      <Button disabled={!ativa || !leadId || ocupado} onClick={() => void inscrever()}>{t("Enroll")}</Button>
    </Card>
    <div className="flex items-center justify-between"><h2 className="font-semibold">{t("Enrollments and activity")}</h2><Button variant="outline" disabled={ocupado} onClick={() => void carregar()}>{t("Refresh")}</Button></div>
    {erro ? <p role="alert">{t("We couldn't load the enrollments.")}</p> : linhas.length === 0 ? <p className="text-sm text-text-muted">{t("No enrollments in this sequence.")}</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{[t("Deal"), t("Status"), t("Sent"), t("Opens"), t("Next step"), t("Actions")].map((rotulo) => <th key={rotulo} className="p-2">{rotulo}</th>)}</tr></thead><tbody>{linhas.map((l) => <tr key={l.id} className="border-t border-border"><td className="p-2">{l.crm_leads?.title ?? t("Deal unavailable")}</td><td className="p-2">{t(l.status)}{l.motivo_parada && <span className="block text-xs text-text-muted">{t(l.motivo_parada)}</span>}{l.ultimo_erro && <span className="block max-w-sm text-xs text-destructive">{t(l.ultimo_erro === "cadencia_delivery_unconfirmed" ? "The provider may have accepted this email. Sending wasn't confirmed and the enrollment stopped to avoid a duplicate. Check the provider before starting another send." : "The step failed. Check the settings before continuing.")}</span>}</td><td className="p-2 tabular-nums">{l.emails_enviados}</td><td className="p-2 tabular-nums">{l.rastreio_consentido ? l.aberturas : t("No permission")}</td><td className="p-2">{l.status === "ativa" ? <time dateTime={l.proximo_em}>{instante(l.proximo_em)}</time> : "—"}</td><td className="space-x-2 p-2"><Button variant="outline" size="sm" onClick={() => void carregarEventos(l.id)}>{t("View history")}</Button>{l.status === "ativa" && <Button variant="outline" size="sm" disabled={ocupado} onClick={() => void retirar(l.id)}>{t("Remove")}</Button>}</td></tr>)}</tbody></table></div>}
    {erroMais && <p role="alert">{t("We couldn't load more enrollments.")}</p>}
    {cursor && <Button variant="outline" disabled={maisOcupado} onClick={() => void maisInscricoes()}>{t("Load more enrollments")}</Button>}
    {historico && <Card className="space-y-3 p-4" aria-label={t("Enrollment history")}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">{t("Enrollment history")}</h3><Button variant="ghost" onClick={() => { ++consultaHistorico.current; setHistorico(null); }}>{t("Close")}</Button></div>
      {erroEventos && <p role="alert">{t("We couldn't load the events.")}</p>}
      {eventos.length === 0 && !eventosOcupado && !erroEventos && <p>{t("No events in this enrollment.")}</p>}
      <ol className="space-y-2">{eventos.map((e) => <li key={e.id} className="flex flex-wrap gap-x-3 text-sm"><time dateTime={e.created_at}>{instante(e.created_at)}</time><span>{t(ROTULOS_EVENTO[e.tipo] ?? e.tipo)}</span></li>)}</ol>
      {erroEventos && <Button variant="outline" disabled={eventosOcupado} onClick={() => void carregarEventos(historico, cursorEventos ?? undefined)}>{t("Try again")}</Button>}
      {cursorEventos && !erroEventos && <Button variant="outline" disabled={eventosOcupado} onClick={() => void carregarEventos(historico, cursorEventos)}>{t("Load more events")}</Button>}
      {eventosOcupado && <p role="status">{t("Loading history…")}</p>}
    </Card>}
    <p className="text-xs text-text-muted">{t("Opens may include automatic fetches by the provider. This module doesn't measure clicks, replies or bounces.")}</p>
  </div>;
}
