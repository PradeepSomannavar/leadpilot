"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { ImportarLeads } from "@/app/app/kanban/_components/ImportarLeads";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ChatThread } from "@/components/inbox/ChatThread";
import { Composer } from "@/components/inbox/Composer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useVoiceCall } from "@/components/voice/VoiceCallContext";
import { useActiveOrg, useUser } from "@/hooks/auth/AuthProvider";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useTeamMembers } from "@/hooks/team/useTeamMembers";
import { useVoiceSessionStatus } from "@/hooks/voice/useVoiceSessionStatus";
import { apiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { filtrarLigacoes } from "@/lib/cold-call/filtrar-ligacoes";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  aceitaResultadoDaLigacao,
  caminhoDaLigacao,
  comoTerminou,
  ETAPAS_DA_FILA,
  linhasDoRoteiro,
  ordenarFila,
  RESULTADOS,
  RESULTADOS_DA_LIGACAO,
  ROTULO_DE_NAO_LIGAR,
  type MotivoParaNaoLigar,
  type ResultadoDaLigacao,
} from "@/lib/cold-call/regras";
import { liberarSons, tocarAtendeu, tocarDiscando, tocarEncerrou, tocarRecusada } from "@/lib/cold-call/sons";
import { GuiaDoColdCall, guiaJaVisto } from "./_guia";
import {
  ArrowRight,
  CalendarCheck,
  CalendarPlus,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChartBar,
  Check,
  Clock,
  ClockCounterClockwise,
  Copy,
  Fire,
  ListChecks,
  MagnifyingGlass,
  Pause,
  Phone,
  PhoneOutgoing,
  PhoneX,
  Play,
  Trash,
  Users,
  Voicemail,
  Warning,
  Waveform,
  WhatsappLogo,
  XCircle,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Attempt {
  resultado: ResultadoDaLigacao | null;
  em: string;
}

interface Lead {
  id: string;
  titulo: string;
  descricao: string | null;
  tags: string[];
  contato_id: string | null;
  tem_foto: boolean;
/** Blocked, personal or anonymized: stays visible in the list but receives no calls. */
  nao_ligar: MotivoParaNaoLigar | null;
  contato_nome: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  conversa_id: string | null;
  responsavel_id: string | null;
  etapa: string;
  etapa_nome: string;
  tentativas: number;
  ultima_tentativa_em: string | null;
  ultimo_resultado: ResultadoDaLigacao | null;
  historico: Attempt[];
  criado_em: string;
}

interface Data {
  funil: { id: string; name: string; slug: string; description: string | null; position: number; is_default: boolean } | null;
  roteiro: string;
  leads: Lead[];
}

const QUERY_KEY = ["cold-call"];
const PAGE_SIZE = 12;

function formatDateTime(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatTime(iso: string, language: string): string {
  return new Date(iso).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
}

/** How the caller introduces themselves in the script: first name or the start of their email. */
function firstName(user: { full_name: string | null; email: string }): string {
  const displayName = (user.full_name ?? "").trim() || user.email.split("@")[0]!;
  const first = displayName.split(/[\s._-]+/)[0]!;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function initials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function Initials({ nome: displayName, tamanho: size = "size-8" }: { nome: string; tamanho?: string }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent-soft text-[11px] font-bold text-accent",
        size,
      )}
      aria-hidden
    >
      {initials(displayName)}
    </span>
  );
}

/**
 * The call outcome in the contact column. For contacts who cannot receive calls (blocked,
 * personal, anonymized), it is disabled and explains why: the server would reject it with 403.
 */
export function SeletorDoResultado({
  valor: value,
  aoMudar: onChange,
  naoLigar: doNotCall,
}: {
  valor: ResultadoDaLigacao | null;
  aoMudar: (outcome: ResultadoDaLigacao | null) => void;
  naoLigar: MotivoParaNaoLigar | null;
}) {
  const t = useT();
  const acceptsOutcome = aceitaResultadoDaLigacao(doNotCall);
  return (
    <>
      <label className="mt-3 block text-xs text-text-muted" htmlFor="resultado-cold-call">
        {t("Cold Call outcome")}
      </label>
      <select
        id="resultado-cold-call"
        value={acceptsOutcome ? (value ?? "") : ""}
        disabled={!acceptsOutcome}
        aria-describedby={doNotCall ? "resultado-cold-call-motivo" : undefined}
        onChange={(e) => onChange((e.target.value || null) as ResultadoDaLigacao | null)}
        className="mt-1 h-10 w-full rounded-xl border border-border bg-surface-elevated/40 px-2 text-sm text-text outline-hidden transition-colors focus:border-accent disabled:opacity-50"
        data-testid="resultado-cold-call"
      >
        <option value="">--</option>
        {RESULTADOS_DA_LIGACAO.map((id) => (
          <option key={id} value={id}>
            {t(RESULTADOS[id].rotulo)}
          </option>
        ))}
      </select>
      {doNotCall && (
        <p id="resultado-cold-call-motivo" className="mt-1 text-xs font-medium text-error" data-testid="motivo-sem-resultado">
          {t("Do not call")} · {t(ROTULO_DE_NAO_LIGAR[doNotCall])}
        </p>
      )}
    </>
  );
}

/** Contacts who cannot receive calls arrive without a phone (omitted by the route): show "Não ligar", not "Sem telefone". */
function displayPhone(lead: Lead, t: (text: string) => string): string {
  return lead.nao_ligar ? t("Do not call") : (lead.telefone ?? t("No phone number"));
}

function LeadPhoto({ lead, tamanho: size = "size-8" }: { lead: Lead; tamanho?: string }) {
  return (
    <Avatar className={cn("shrink-0", size)}>
      {lead.tem_foto && lead.contato_id ? (
        <AvatarImage src={`/api/v1/contacts/${lead.contato_id}/avatar`} alt="" className="object-cover" />
      ) : null}
      <AvatarFallback className="bg-transparent">
        <Initials nome={lead.titulo} tamanho={size} />
      </AvatarFallback>
    </Avatar>
  );
}

export function ColdCall() {
  const t = useT();
  const org = useActiveOrg();
  const qc = useQueryClient();
  const canManage = !!org && ROLE_RANK[org.role] >= ROLE_RANK.manager;
  const [session, setSession] = useState<string[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [guide, setGuide] = useState(false);

    // After mounting: the server cannot access browser storage.
  useEffect(() => {
    if (!guiaJaVisto()) setGuide(true);
  }, []);

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await apiClient.get<{ data: Data }>("/api/v1/cold-call")).data,
  });

  const create = useMutation({
    mutationFn: () => apiClient.post("/api/v1/cold-call", {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
    onError: showApiError,
  });

  const data = query.data;

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <h1>{t("Cold Call")}</h1>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  }

  if (query.isError || !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <h1>{t("Cold Call")}</h1>
        <p className="text-sm text-text-muted">{t("I couldn't load the call queue.")}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("Try again")}
        </Button>
      </div>
    );
  }

  if (!data.funil) {
    return (
      <div className="flex flex-col gap-4">
        <h1>{t("Cold Call")}</h1>
        <section className="flex max-w-2xl flex-col items-start gap-4 rounded-2xl border border-border/70 bg-surface p-6">
          <span className="flex size-12 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Phone size={24} weight="duotone" aria-hidden />
          </span>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-text">{t("Build your call queue")}</h2>
            <p className="mt-1 text-sm leading-relaxed text-text-muted">
              {t("We created a pipeline just for cold calling, with the stages and a script you can edit. Then import the list and start calling, one lead at a time.")}
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => create.mutate()} disabled={create.isPending} data-testid="criar-funil-cold-call">
              {t("Create cold call pipeline")}
            </Button>
          ) : (
            <p className="text-sm text-text-muted">{t("Ask whoever manages the CRM to create the pipeline.")}</p>
          )}
        </section>
      </div>
    );
  }

  if (session) {
    return <Session roteiro={data.roteiro} leads={data.leads} ordemInicial={session} aoSair={() => setSession(null)} />;
  }

  return (
    <>
      <Queue
        leads={data.leads}
        funil={data.funil}
        podeGerenciar={canManage}
        aoComecar={setSession}
        aoEditarRoteiro={() => setEditing(true)}
        aoAbrirGuia={() => setGuide(true)}
      />
      {editing && <ScriptEditor roteiro={data.roteiro} aoFechar={() => setEditing(false)} />}
      {guide && <GuiaDoColdCall aoFechar={() => setGuide(false)} />}
    </>
  );
}

function Queue({
  leads,
  funil: pipeline,
  podeGerenciar: canManage,
  aoComecar: onStart,
  aoEditarRoteiro: onEditScript,
  aoAbrirGuia: onOpenGuide,
}: {
  leads: Lead[];
  funil: NonNullable<Data["funil"]>;
  podeGerenciar: boolean;
  aoComecar: (ids: string[]) => void;
  aoEditarRoteiro: () => void;
  aoAbrirGuia: () => void;
}) {
  const t = useT();
  const language = useTagDeIdioma();
  const qc = useQueryClient();
  const [stage, setStage] = useState("fila");
  const [search, setSearch] = useState("");
  const [ownerId, setOwner] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<Lead | null>(null);
  const members = useTeamMembers({ enabled: canManage });

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members.data?.data ?? []) map.set(m.user_id, m.full_name || m.email || "");
    return map;
  }, [members.data]);

  const queue = useMemo(() => ordenarFila(leads), [leads]);
  const stages = useMemo(() => {
    const seen = new Map<string, string>();
    for (const l of leads) seen.set(l.etapa, l.etapa_nome);
    return [...seen.entries()];
  }, [leads]);

  const visible = useMemo(() => {
    const base = stage === "fila" ? queue : stage === "todos" ? leads : leads.filter((l) => l.etapa === stage);
  // #4167: term matching belongs to `lib/cold-call/filtrar-ligacoes.ts`, outside
  // the component. Filtering by stage and owner still belongs to the screen.
    return filtrarLigacoes(base, search).filter((l) => !ownerId || l.responsavel_id === ownerId);
  }, [search, stage, queue, leads, ownerId]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const pageItems = visible.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const allSelected = pageItems.length > 0 && pageItems.every((l) => selected.has(l.id));

  const remove = useMutation({
    mutationFn: (lead: Lead) =>
      apiClient.post("/api/v1/cold-call/resultado", { lead_id: lead.id, resultado: "removido" }),
    onSuccess: () => {
      setRemoving(null);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: showApiError,
  });

  const start = () => {
    const order = queue.filter((l) => !l.nao_ligar && (selected.size === 0 || selected.has(l.id))).map((l) => l.id);
    if (order.length > 0) onStart(order);
  };

  const filterClass =
    "h-10 rounded-lg border border-border bg-surface-elevated/40 px-3 text-sm text-text outline-hidden focus:border-accent";

  return (
    <div className="flex flex-col gap-4" data-testid="fila-de-ligacoes">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border/70 pb-3">
        <h1>{t("Cold Call")}</h1>
        <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label={t("Cold Call")}>
          <span className="border-b-2 border-accent px-3 py-1.5 font-semibold text-accent">{t("Manual actions")}</span>
          {canManage && (
            <button type="button" onClick={onEditScript} className="px-3 py-1.5 text-text-muted hover:text-text" data-testid="editar-roteiro">
              {t("Script")}
            </button>
          )}
          <Link href={`/app/pipelines/${pipeline.id}`} className="px-3 py-1.5 text-text-muted hover:text-text">
            {t("Pipeline")}
          </Link>
          <button type="button" onClick={onOpenGuide} className="px-3 py-1.5 text-text-muted hover:text-text" data-testid="abrir-guia">
            {t("How to set up")}
          </button>
        </nav>
        <div className="ml-auto">
          {/* QueryClient does not refetch on focus, and staleTime is 30 s: without this, the queue
              stayed at "(0)" after importing until the page was reloaded. */}
          <ImportarLeads funis={[pipeline]} onImportado={() => void qc.invalidateQueries({ queryKey: QUERY_KEY })} />
        </div>
      </header>

      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-text">{t("Manual actions")}</h2>
          <p className="mt-0.5 text-sm text-text-muted">
            {t("Calls to make, one contact at a time, with the script and the outcome of each one.")}
          </p>
        </div>
        <Button onClick={start} disabled={!queue.some((l) => !l.nao_ligar)} data-testid="vamos-comecar">
          <Play size={16} className="mr-2" weight="fill" aria-hidden /> {t("Let's start")}
        </Button>
      </section>

      <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border/60 p-3">
          <select
            value={stage}
            onChange={(e) => {
              setStage(e.target.value);
              setPage(0);
            }}
            aria-label={t("Stage")}
            className={filterClass}
            data-testid="filtro-etapa"
          >
            <option value="fila">{t("Call queue")} ({queue.length})</option>
            <option value="todos">{t("All")} ({leads.length})</option>
            {stages.map(([slug, displayName]) => (
              <option key={slug} value={slug}>
                {displayName} ({leads.filter((l) => l.etapa === slug).length})
              </option>
            ))}
          </select>
          <div className="relative min-w-52 flex-1 sm:max-w-72">
            <MagnifyingGlass size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-text-muted" aria-hidden />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder={t("Search by name or phone")}
              aria-label={t("Search by name or phone")}
              className="h-10 pl-9"
            />
          </div>
          {canManage && (
            <select
              value={ownerId}
              onChange={(e) => {
                setOwner(e.target.value);
                setPage(0);
              }}
              aria-label={t("Select owner")}
              className={filterClass}
            >
              <option value="">{t("Select owner")}</option>
              {[...names.entries()].map(([id, displayName]) => (
                <option key={id} value={id}>
                  {displayName}
                </option>
              ))}
            </select>
          )}
          {selected.size > 0 && (
            <span className="ml-auto text-sm text-text-muted">
              {selected.size} {t("selected")}
            </span>
          )}
        </div>

        {visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <Phone size={32} className="text-text-muted" weight="duotone" aria-hidden />
            <p className="font-semibold text-text">
              {leads.length === 0 ? t("No leads to call yet") : t("Nothing in this list")}
            </p>
            {leads.length === 0 && (
              <p className="max-w-md text-sm text-text-muted">
                {t("Import a spreadsheet: leads go into the In queue stage, ready for the first call.")}
              </p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-border/70 text-xs font-medium text-text-muted">
                <tr>
                  <th className="w-10 py-3 pl-4">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      aria-label={t("Select all")}
                      className="size-4 accent-[var(--color-accent)]"
                      onChange={() =>
                        setSelected((currentItems) => {
                          const next = new Set(currentItems);
                          for (const l of pageItems) {
                            if (allSelected) next.delete(l.id);
                            else next.add(l.id);
                          }
                          return next;
                        })
                      }
                    />
                  </th>
                  <th className="px-3 py-3 font-medium">{t("Contacts")}</th>
                  <th className="px-3 py-3 font-medium">{t("Campaign/flow")}</th>
                  <th className="px-3 py-3 font-medium">{t("Assigned to")}</th>
                  <th className="px-3 py-3 font-medium">{t("Type")}</th>
                  <th className="px-3 py-3 font-medium">{t("Status")}</th>
                  <th className="px-3 py-3 font-medium">{t("Date added")}</th>
                  <th className="w-10 px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {pageItems.map((lead) => {
                  const inQueue = ETAPAS_DA_FILA.includes(lead.etapa);
                  const ownerName = lead.responsavel_id ? names.get(lead.responsavel_id) : null;
                  return (
                    <tr key={lead.id} className="border-b border-border/40 last:border-0 hover:bg-surface-elevated/50" data-testid="linha-da-fila">
                      <td className="py-2.5 pl-4">
                        <input
                          type="checkbox"
                          checked={selected.has(lead.id)}
                          aria-label={`${t("Select")} ${lead.titulo}`}
                          className="size-4 accent-[var(--color-accent)]"
                          onChange={() =>
                            setSelected((currentItems) => {
                              const next = new Set(currentItems);
                              if (next.has(lead.id)) next.delete(lead.id);
                              else next.add(lead.id);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          disabled={!inQueue}
                          className="flex items-center gap-2.5 text-left font-medium text-text enabled:hover:text-accent"
                          onClick={() => {
                            const rest = queue.filter((l) => l.id !== lead.id && !l.nao_ligar).map((l) => l.id);
                            onStart([lead.id, ...rest]);
                          }}
                        >
                          <LeadPhoto lead={lead} />
                          <span>
                            <span className="block">{lead.titulo}</span>
                            <span className="block text-xs font-normal tabular-nums text-text-muted">
                              {displayPhone(lead, t)}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-text">
                        <span className="inline-flex items-center gap-1.5">
                          <Phone size={14} weight="fill" className="text-accent" aria-hidden /> {t("Cold Call")}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-text">
                        {ownerName ? (
                          <span className="inline-flex items-center gap-2">
                            <Initials nome={ownerName} tamanho="size-6" /> {ownerName}
                          </span>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-text">{t("Connection")}</td>
                      <td className="px-3 py-2.5 text-text">
                        {lead.nao_ligar ? (
                          <span className="font-medium text-error" data-testid="nao-ligar">
                            {t("Do not call")} · {t(ROTULO_DE_NAO_LIGAR[lead.nao_ligar])}
                          </span>
                        ) : lead.tentativas === 0 && lead.etapa === "na-fila" ? (
                          t("Not started")
                        ) : (
                          t(lead.etapa_nome)
                        )}
                        {lead.tentativas > 0 && (
                          <span className="ml-1.5 text-xs tabular-nums text-text-muted">· {lead.tentativas}x</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-text-muted">{formatDateTime(lead.criado_em, language)}</td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          title={t("Remove from the queue")}
                          aria-label={`${t("Remove from the queue")}: ${lead.titulo}`}
                          onClick={() => setRemoving(lead)}
  // 44 px target on mobile, like Button size="icon"; compact only from lg upward.
                          className="flex size-11 items-center justify-center rounded-md text-text-muted hover:text-error lg:size-8"
                        >
                          <Trash size={17} aria-hidden />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {visible.length > 0 && (
          <footer className="flex items-center justify-end gap-2 border-t border-border/60 p-3">
            <span className="mr-auto pl-1 text-xs tabular-nums text-text-muted">
              {t("Page")} {current + 1} {t("of")} {pages}
            </span>
            <Button variant="outline" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
              <CaretLeft size={14} className="mr-1" aria-hidden /> {t("Previous")}
            </Button>
            <Button variant="outline" size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
              {t("Next")} <CaretRight size={14} className="ml-1" aria-hidden />
            </Button>
          </footer>
        )}
      </section>

      {removing && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setRemoving(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Remove from the queue?")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-text-muted">
              «{removing.titulo}» {t("leaves the queue and the lead is marked as lost in the pipeline. Nothing is deleted, and the history stays there.")}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRemoving(null)}>
                {t("Cancel")}
              </Button>
              <Button onClick={() => remove.mutate(removing)} disabled={remove.isPending} data-testid="confirmar-remocao">
                {t("Remove from the queue")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ScriptEditor({ roteiro: script, aoFechar: onClose }: { roteiro: string; aoFechar: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [text, setText] = useState(script);
  const save = useMutation({
    mutationFn: () => apiClient.patch("/api/v1/cold-call", { roteiro: text }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      toast.success(t("Script saved."));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Cold call script")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-text-muted">
          {t("Use [company name] and [your name]: during the call, they become the lead's name and yours.")}
        </p>
        <p className="text-sm text-text-muted">
          {t("Use # for headings, [Mark] at the start of a line for the situation, and the blanks [business name] and [your name].")}
        </p>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={16}
          aria-label={t("Cold call script")}
          data-testid="texto-do-roteiro"
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !text.trim()} data-testid="salvar-roteiro">
            {t("Save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Accordion({ titulo: title, icone: icon, aberta: initiallyOpen = false, children }: { titulo: string; icone?: ReactNode; aberta?: boolean; children: ReactNode }) {
  const [isOpen, setOpen] = useState(initiallyOpen);
  return (
    <section>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="flex w-full items-center justify-between gap-2 rounded-lg py-1.5 text-sm font-semibold text-text transition-colors hover:text-accent"
      >
        <span className="flex items-center gap-1.5">
          {icon}
          {title}
        </span>
        <CaretDown size={15} className={cn("text-text-muted transition-transform duration-200", isOpen && "rotate-180")} aria-hidden />
      </button>
      {isOpen && <div className="pt-2 text-sm">{children}</div>}
    </section>
  );
}

function ContactField({ rotulo: label, valor: value }: { rotulo: string; valor: string | null }) {
  if (!value) return null;
  return (
    <div className="mb-2.5 last:mb-0">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="break-words text-text">{value}</p>
    </div>
  );
}

/**
 * Temperature comes from actual call history, not a guess: requesting a meeting
 * is hot, follow-up is warm, and contacts not yet attempted are new.
 */
function leadTemperature(lead: Lead): { rotulo: string; destaque: boolean } {
  if (lead.etapa === "reuniao-pedida") return { rotulo: "Lead quente", destaque: true };
  if (lead.etapa === "follow-up") return { rotulo: "Lead morno", destaque: true };
  if (lead.tentativas > 0) return { rotulo: "Lead frio", destaque: false };
  return { rotulo: "Lead novo", destaque: false };
}

const CARD = "rounded-2xl border border-border/60 bg-surface";

/** Height of each waveform bar: fixed so the drawing does not change on every render. */
const WAVES = Array.from({ length: 41 }, (_, i) => {
  const center = 1 - Math.abs(i - 20) / 21;
  return Math.round(12 + center * 62 * (0.45 + 0.55 * Math.abs(Math.sin(i * 1.7))));
});

function AudioWaves({ ativa: active }: { ativa: boolean }) {
  return (
    <div className={cn("cc-ondas flex h-14 items-center justify-center gap-[3px]", active && "cc-ondas-ativa")} aria-hidden>
      {WAVES.map((height, i) => (
        <span
          key={i}
          className="cc-onda w-[2px] rounded-full bg-accent"
          style={{ height: `${height}%`, animationDelay: `${(i % 9) * 90}ms`, opacity: active ? 0.95 : 0.3 }}
        />
      ))}
    </div>
  );
}

const OUTCOME_ICONS: Record<string, typeof Phone> = {
  nao_atendeu: PhoneX,
  caixa_postal: Voicemail,
  follow_up: CalendarCheck,
  reuniao: CalendarPlus,
  sem_interesse: XCircle,
  numero_errado: Warning,
};

type ScriptTab = "roteiro" | "abertura" | "tarefas" | "historico";

function Session({
  roteiro: script,
  leads,
  ordemInicial: initialOrder,
  aoSair: onExit,
}: {
  roteiro: string;
  leads: Lead[];
  ordemInicial: string[];
  aoSair: () => void;
}) {
  const t = useT();
  const language = useTagDeIdioma();
  const qc = useQueryClient();
  const user = useUser();
  const { data: voice } = useVoiceSessionStatus();
  // Freeze the order at the start: a just-attempted contact must not jump to the front mid-session.
  const [order] = useState(initialOrder);
  const [position, setPosition] = useState(0);
  const [outcome, setOutcome] = useState<ResultadoDaLigacao | null>(null);
  const [note, setNote] = useState("");
  const [completed, setCompleted] = useState(0);
  const [scriptTab, setScriptTab] = useState<ScriptTab>("roteiro");
  // Four columns do not fit on a laptop: Resumo and Roteiro share the same space through tabs.
  const [rightSide, setRightSide] = useState<"resumo" | "roteiro">("resumo");
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [removing, setRemoving] = useState(false);
  const lead = leads.find((l) => l.id === order[position]) ?? null;
  const organization = useActiveOrg();

  const callState = useCallState(lead);

  const next = () => {
    callState.limpar();
    setOutcome(null);
    setNote("");
    setScriptTab("roteiro");
    setRemoving(false);
    setPosition((p) => p + 1);
  };

  const save = useMutation({
    mutationFn: (r: ResultadoDaLigacao) =>
      apiClient.post("/api/v1/cold-call/resultado", { lead_id: lead!.id, resultado: r, nota: note.trim() || undefined }),
    onSuccess: (_d, r) => {
      if (r !== "removido") setCompleted((n) => n + 1);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      next();
    },
    onError: showApiError,
  });

  const proceed = () => {
    if (outcome && aceitaResultadoDaLigacao(lead?.nao_ligar)) save.mutate(outcome);
    else next();
  };

  const lines = useMemo(
    () => (lead ? linhasDoRoteiro(script, { negocio: lead.titulo, quemLiga: firstName(user), suaEmpresa: organization?.name }) : []),
    [lead, script, user, organization?.name],
  );
  const tabLines = useMemo(() => {
    if (scriptTab !== "abertura") return lines;
    const secondHeading = lines.findIndex((l, i) => i > 0 && l.tipo === "titulo");
    return secondHeading > 0 ? lines.slice(0, secondHeading) : lines;
  }, [scriptTab, lines]);

  const conversion = useMemo(() => {
    const attempted = leads.filter((l) => l.tentativas > 0).length;
    const meetings = leads.filter((l) => l.etapa === "reuniao-pedida").length;
    return attempted > 0 ? Math.round((meetings / attempted) * 100) : 0;
  }, [leads]);

  if (!lead) {
    return (
      <div className="flex flex-col items-start gap-3" data-testid="sessao-concluida">
        <h1>{t("Cold Call")}</h1>
        <section className={cn(CARD, "flex w-full max-w-xl flex-col items-start gap-3 p-6")}>
          <h2 className="text-xl font-bold tracking-tight text-text">{t("Queue finished")}</h2>
          <p className="text-sm text-text-muted">
            {completed} {t("calls recorded in this session.")}
          </p>
          <Button onClick={onExit}>{t("Back to the queue")}</Button>
        </section>
      </div>
    );
  }

  const onCall = callState.fase === "discando" || callState.fase === "na-linha";
  const temperature = leadTemperature(lead);
  const time = `${String(Math.floor(callState.segundos / 60)).padStart(2, "0")}:${String(callState.segundos % 60).padStart(2, "0")}`;
  const voiceReady = !!voice?.configured && !!voice.paired;

  const switchSide = (
    <div className="hidden shrink-0 rounded-lg bg-surface-elevated/60 p-0.5 lg:flex 2xl:hidden" role="tablist" aria-label={t("Dashboard")}>
      {(
        [
          ["resumo", t("Summary")],
          ["roteiro", t("Script")],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={rightSide === id}
          onClick={() => setRightSide(id)}
          data-testid={`lado-${id}`}
          className={cn(
            "flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            rightSide === id ? "bg-accent text-accent-foreground" : "text-text-muted hover:text-text",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-[calc(100dvh-var(--faixas-de-cima,0px)-7rem)]" data-testid="sessao-de-ligacao">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        <span className="flex size-11 items-center justify-center rounded-xl border border-accent/30 bg-accent-soft text-accent">
          <Phone size={22} weight="fill" aria-hidden />
        </span>
        <h1 className="!text-2xl">{t("Cold Call")}</h1>
        <span className="border-b-2 border-accent px-1 pb-1 text-sm font-semibold text-accent">{t("Turning on")}</span>
        <span className="pb-1 text-sm tabular-nums text-text-muted">
          {t("Lead")} {position + 1} {t("of")} {order.length}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="flex h-10 items-center gap-2 rounded-xl border border-border/70 bg-surface px-3 text-sm text-text" data-testid="status-no-topo">
            <Waveform size={18} className={onCall ? "text-accent" : "text-text-muted"} aria-hidden />
            <span className={cn("size-2 rounded-full", voiceReady ? "bg-accent" : "bg-text-muted")} aria-hidden />
            {callState.fase === "pronta" ? (voiceReady ? t("Online") : t("Device dialer")) : t(callState.rotulo)}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="transition-transform active:scale-95"
            onClick={onExit}
            title={t("Pause")}
            aria-label={t("Pause")}
            data-testid="pausar-sessao"
          >
            <Pause size={16} weight="fill" aria-hidden />
          </Button>
          <Button onClick={proceed} disabled={save.isPending} className="transition-transform active:scale-[.98]" data-testid="seguir-no-topo">
            {t("Next")} <ArrowRight size={16} className="ml-2" aria-hidden />
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(230px,250px)_minmax(0,1fr)_minmax(280px,24vw)] 2xl:grid-cols-[minmax(250px,280px)_minmax(0,1fr)_minmax(280px,300px)_minmax(320px,22vw)]">
        {/* Column 1: the contact */}
        <aside className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto [scrollbar-width:thin]">
          <section className={cn(CARD, "p-4")}>
            <button type="button" onClick={onExit} className="mb-3 flex items-center gap-2 text-sm font-semibold text-text transition-colors hover:text-accent">
              <Users size={16} aria-hidden /> {t("Contact Info")}
            </button>
            <div className="flex items-center gap-3">
              <span className="relative">
                <LeadPhoto lead={lead} tamanho="size-14" />
                <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface bg-accent" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate font-bold text-text" title={lead.titulo}>
                  {lead.titulo}
                </p>
                <p className="text-sm tabular-nums text-text-muted">{displayPhone(lead, t)}</p>
              </div>
            </div>
            <span
              className={cn(
                "mt-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                temperature.destaque ? "border-accent/40 text-accent" : "border-border text-text-muted",
              )}
              data-testid="temperatura-do-lead"
            >
              <Fire size={13} weight="fill" aria-hidden /> {t(temperature.rotulo)}
            </span>
            {lead.tags.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {lead.tags.map((tag) => (
                  <li key={tag} className="rounded-md border border-border/70 px-2 py-0.5 text-xs text-text-muted">
                    {tag}
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-col gap-1 border-t border-border/50 pt-2">
              <Accordion titulo={t("Contact")}>
                <ContactField rotulo={t("Name")} valor={lead.contato_nome ?? lead.titulo} />
                <ContactField rotulo={t("Email")} valor={lead.email} />
                <ContactField rotulo={t("Address")} valor={lead.endereco} />
                {lead.descricao && (
                  <p className="mb-2 whitespace-pre-wrap break-words leading-relaxed text-text-muted">{lead.descricao}</p>
                )}
                {lead.contato_id && (
                  <Link href={`/app/contacts/${lead.contato_id}`} className="text-accent hover:underline">
                    {t("View contact")}
                  </Link>
                )}
              </Accordion>
            </div>

            <div className="mt-2 rounded-xl border border-border/60 bg-surface-elevated/30 px-3 py-2.5">
              <p className="flex items-center justify-between gap-2 text-sm font-medium text-text">
                <span className="flex items-center gap-1.5">
                  <Phone size={15} weight="fill" aria-hidden /> {t("Cold Calls")}
                </span>
                <span className="flex size-5 items-center justify-center rounded-full bg-accent text-[11px] font-bold tabular-nums text-accent-foreground">
                  {lead.tentativas}
                </span>
              </p>
            </div>
            <SeletorDoResultado valor={outcome} aoMudar={setOutcome} naoLigar={lead.nao_ligar} />
            <p className="mt-2 text-xs tabular-nums text-text-muted">
              {t("Attempts")}: {lead.tentativas}
            </p>
          </section>

          <section className={cn(CARD, "grid grid-cols-3 divide-x divide-border/50 py-3 text-center")} data-testid="metricas-da-ligacao">
            <div className="px-1">
              <Phone size={18} className="mx-auto text-accent" aria-hidden />
              <p className="mt-1 text-lg font-bold tabular-nums text-text">{lead.tentativas}</p>
              <p className="text-[11px] text-text-muted">{t("Attempts")}</p>
            </div>
            <div className="px-1">
              <Clock size={18} className="mx-auto text-accent" aria-hidden />
              <p className="mt-1 text-lg font-bold tabular-nums text-text">{time}</p>
              <p className="text-[11px] text-text-muted">{t("Duration")}</p>
            </div>
            <div className="px-1" title={t("Queue leads who asked for a meeting, among those already attempted")}>
              <Check size={18} className="mx-auto text-accent" aria-hidden />
              <p className="mt-1 text-lg font-bold tabular-nums text-text">{conversion}%</p>
              <p className="text-[11px] text-text-muted">{t("Conversion")}</p>
            </div>
          </section>

          <section
            className={cn(
              "shrink-0 rounded-2xl border p-4 text-center transition-colors duration-300",
              onCall ? "border-accent/40 bg-accent-soft" : "border-border/60 bg-surface",
            )}
            data-testid="cartao-da-ligacao"
          >
            <Waveform size={22} className={cn("mx-auto", onCall ? "text-accent" : "text-text-muted")} aria-hidden />
            <p className="mt-1 text-sm font-semibold text-text">{onCall ? t("Call in progress") : t(callState.rotulo)}</p>
            <p className="text-xs text-text-muted">
              {onCall ? t("Stay focused and follow the script.") : t("When you call, the progress shows up here.")}
            </p>
            <AudioWaves ativa={onCall} />
          </section>
        </aside>

        {/* Column 2: the conversation */}
        <section className={cn(CARD, "flex min-h-[480px] min-w-0 flex-col overflow-hidden lg:min-h-0")} data-testid="conversa-do-lead">
          <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-4 py-3">
            <span className="relative">
              <LeadPhoto lead={lead} tamanho="size-10" />
              <span className="absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full border-2 border-surface bg-accent text-accent-foreground" aria-hidden>
                <WhatsappLogo size={9} weight="fill" />
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-bold text-text" title={lead.titulo}>
                {lead.titulo}
              </h2>
              <p className="flex items-center gap-1 text-xs tabular-nums text-text-muted">
                <Phone size={12} aria-hidden /> {displayPhone(lead, t)}
              </p>
            </div>
          </header>

          {lead.historico.length > 0 && (
            <ul className="flex shrink-0 flex-wrap justify-end gap-1.5 border-b border-border/50 px-4 py-2" data-testid="historico-de-ligacoes">
              {lead.historico.slice(-3).map((h) => (
                <li key={h.em} className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2 py-1 text-xs text-text">
                  <Phone size={12} weight="fill" className="text-accent" aria-hidden />
                  {h.resultado && RESULTADOS[h.resultado] ? t(RESULTADOS[h.resultado].rotulo) : t("Connection")}
                  <span className="tabular-nums text-text-muted">{formatTime(h.em, language)}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="relative min-h-0 flex-1 overflow-hidden">
            {lead.conversa_id ? (
              <ChatThread conversationId={lead.conversa_id} contatoId={lead.contato_id} dono={{ userId: null, nome: null }} soNaCaixa />
            ) : (
              <div className="flex h-full min-h-48 flex-col items-center justify-center gap-1 p-6 text-center">
                <WhatsappLogo size={30} className="text-text-muted" aria-hidden />
                <p className="text-sm font-medium text-text">{t("No conversation with this contact yet")}</p>
                <p className="max-w-xs text-xs text-text-muted">
                  {t("When there's a WhatsApp message, it shows up here, together with the calls.")}
                </p>
              </div>
            )}
          </div>
          <div className="shrink-0 border-t border-border/60 p-2">
            {lead.conversa_id ? (
              <Composer
                key={lead.conversa_id}
                conversationId={lead.conversa_id}
                contactName={lead.contato_nome}
                contactDisplayName={lead.contato_nome}
                currentContactId={lead.contato_id}
                usuarioId={user.id}
              />
            ) : (
              <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface-elevated/40 px-4 py-3 text-sm text-text-muted">
                {t("Type a message...")}
                <span className="ml-auto text-xs">{t("Start the conversation from the Inbox")}</span>
              </div>
            )}
          </div>
        </section>

        {/* Column 3: the call summary */}
        <section
          className={cn(CARD, "min-h-0 flex-col gap-3 p-4 max-lg:order-first lg:overflow-y-auto [scrollbar-width:thin]", rightSide === "resumo" ? "flex" : "flex lg:hidden 2xl:flex")}
          data-testid="painel-de-chamada"
        >
          {switchSide}
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex min-w-0 items-center gap-2 font-bold text-text">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <PhoneOutgoing size={17} weight="fill" aria-hidden />
              </span>
              {t("Call Summary")}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSummaryOpen(!summaryOpen)}
                aria-label={summaryOpen ? t("Collapse summary") : t("Open summary")}
                title={summaryOpen ? t("Collapse summary") : t("Open summary")}
                className="rounded-md p-1 text-text-muted transition-colors hover:text-text"
              >
                <CaretDown size={15} className={cn("transition-transform duration-200", summaryOpen && "rotate-180")} aria-hidden />
              </button>
            </div>
          </div>

          {summaryOpen && (
            <div className="rounded-xl border border-border/60 bg-surface-elevated/30 p-3">
              <div className="flex gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <ChartBar size={22} weight="fill" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug text-text">{lead.titulo}</p>
                  <p className="mt-0.5 flex items-center gap-1 text-xs tabular-nums text-text-muted">
                    <Phone size={12} aria-hidden /> {displayPhone(lead, t)}
                  </p>
                </div>
              </div>
              <p className="mt-3 flex flex-wrap items-center justify-center gap-2" data-testid="status-da-chamada">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium",
                    callState.fase === "encerrada" ? "border-border text-text-muted" : "border-accent/40 text-accent",
                  )}
                >
                  <span className={cn("size-2 rounded-full", callState.fase === "encerrada" ? "bg-text-muted" : "bg-accent", onCall && "animate-pulse")} aria-hidden />
                  {t(callState.rotulo)}
                </span>
                {callState.fase !== "pronta" && <span className="text-sm font-bold tabular-nums text-text">{time}</span>}
                {callState.motivo && <span className="text-xs text-text-muted">{callState.motivo}</span>}
              </p>
              {!callState.viaCrm && !lead.nao_ligar && callState.fase === "pronta" && (
                <p className="mt-2 text-center text-[11px] leading-relaxed text-text-muted" data-testid="aviso-sem-telefonia">
                  {t("Calling from the CRM isn't turned on yet. For now, the button opens your device's dialer.")}
                </p>
              )}
              <div className="mt-3 flex gap-2">
                {onCall ? (
                  <Button variant="outline" className="flex-1 border-error/50 text-error transition-transform active:scale-[.98]" onClick={callState.desligar} data-testid="desligar">
                    <PhoneX size={16} className="mr-2" aria-hidden /> {t("Turn off")}
                  </Button>
                ) : lead.nao_ligar ? (
                // Same rejection as the voice route, shown before clicking: the button exists and explains why it cannot call.
                  <div className="flex flex-1 flex-col items-center gap-1">
                    <Button className="w-full" disabled data-testid="ligar">
                      <Phone size={16} className="mr-2" weight="fill" aria-hidden />
                      {t("Do not call")}
                    </Button>
                    <span className="text-center text-xs text-text-muted" data-testid="motivo-nao-ligar">
                      {t(ROTULO_DE_NAO_LIGAR[lead.nao_ligar])}
                    </span>
                  </div>
                ) : lead.telefone ? (
                  <Button className="flex-1 transition-transform active:scale-[.98]" onClick={() => void callState.ligar()} data-testid="ligar">
                    <Phone size={16} className="mr-2" weight="fill" aria-hidden />
                    {callState.fase === "encerrada" ? t("Redial") : t("Turn on")}
                  </Button>
                ) : (
                  <span className="flex-1 text-center text-xs text-text-muted">{t("This lead has no phone number.")}</span>
                )}
                {lead.telefone && !lead.nao_ligar && (
                  <Button
                    variant="outline"
                    size="icon"
                    title={t("Copy number")}
                    aria-label={t("Copy number")}
                    onClick={() => {
                      void copyToClipboard(lead.telefone!).then((copied) =>
                        copied ? toast.success(t("Number copied.")) : toast.error(t("I couldn't copy the number.")),
                      );
                    }}
                  >
                    <Copy size={16} aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-text">{t("Quick Actions")}</h3>
            <div className="grid grid-cols-2 gap-2">
              {RESULTADOS_DA_LIGACAO.map((id) => {
                const Icon = OUTCOME_ICONS[id] ?? Phone;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={outcome === id}
                    disabled={!aceitaResultadoDaLigacao(lead.nao_ligar)}
                    onClick={() => setOutcome(outcome === id ? null : id)}
                    data-testid={`resultado-${id}`}
                    className={cn(
                      "flex min-h-11 items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-xs font-medium transition-all duration-150 active:scale-[.97] disabled:pointer-events-none disabled:opacity-50",
                      outcome === id
                        ? "border-transparent bg-accent text-accent-foreground"
                        : "border-border/70 bg-surface-elevated/30 text-text hover:border-accent/50 hover:bg-surface-elevated/60",
                    )}
                  >
                    <Icon size={17} className="shrink-0" aria-hidden />
                    {t(RESULTADOS[id].rotulo)}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm text-text" htmlFor="anotacao-da-ligacao">
              {t("Call note (optional)")}
            </label>
            <Textarea
              id="anotacao-da-ligacao"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={t("Add a note...")}
              className="min-h-20"
            />
          </div>

          <div className="mt-auto flex items-center gap-2">
            <Button
              className="flex-1 transition-transform active:scale-[.98]"
              onClick={() => outcome && save.mutate(outcome)}
              disabled={!outcome || save.isPending || !aceitaResultadoDaLigacao(lead.nao_ligar)}
              data-testid="salvar-e-seguir"
            >
              <Check size={16} className="mr-2" aria-hidden /> {t("Save")}
            </Button>
            <Button
              variant="outline"
              size="icon"
              title={t("Remove from the queue")}
              aria-label={t("Remove from the queue")}
              onClick={() => setRemoving(true)}
              data-testid="tirar-da-fila"
            >
              <Trash size={16} aria-hidden />
            </Button>
          </div>
          {outcome === "reuniao" && (
            <Link href="/app/agenda" target="_blank" className="text-center text-sm text-accent hover:underline">
              {t("Open the calendar to book the meeting")}
            </Link>
          )}
        </section>

        {/* Column 4: the script */}
        <aside
          className={cn(CARD, "min-h-[320px] min-w-0 flex-col overflow-hidden lg:min-h-0 lg:col-start-3 2xl:col-start-auto", rightSide === "roteiro" ? "flex" : "flex lg:hidden 2xl:flex", rightSide === "roteiro" && "lg:row-start-1")}
          data-testid="coluna-do-roteiro"
        >
          <div className="shrink-0 px-3 pt-3 empty:hidden lg:block 2xl:hidden max-lg:hidden">{switchSide}</div>
          <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-3 pt-2">
            {(
              [
                ["roteiro", t("Script")],
                ["abertura", t("Opening")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setScriptTab(id)}
                aria-pressed={scriptTab === id}
                data-testid={`aba-${id}`}
                className={cn(
                  "border-b-2 px-2 py-2 text-sm font-medium transition-colors",
                  scriptTab === id ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text",
                )}
              >
                {label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-0.5 pb-1">
              {(
                [
                  ["tarefas", ListChecks, t("Tasks")],
                  ["historico", ClockCounterClockwise, t("Calls")],
                ] as const
              ).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scriptTab === id}
                  aria-label={label}
                  title={label}
                  onClick={() => setScriptTab(id)}
                  data-testid={`aba-${id}`}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-md transition-colors",
                    scriptTab === id ? "bg-accent-soft text-accent" : "text-text-muted hover:text-text",
                  )}
                >
                  <Icon size={16} aria-hidden />
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin]">
            {(scriptTab === "roteiro" || scriptTab === "abertura") && (
              <div className="flex flex-col gap-4" data-testid="roteiro">
                {tabLines.map((line, i) =>
                  line.tipo === "titulo" ? (
                    <h3 key={i} className="mt-3 flex items-center gap-2 text-lg font-bold text-text first:mt-0">
                      {i === 0 && <span className="size-2 rounded-full bg-accent" aria-hidden />}
                      {line.texto}
                    </h3>
                  ) : (
                    <p key={i} className="text-base leading-relaxed text-text sm:text-[17px]">
                      {line.marca && <span className="mr-1 font-semibold text-accent">[{line.marca}]</span>}
                      {line.texto}
                    </p>
                  ),
                )}
              </div>
            )}
            {scriptTab === "tarefas" && <ContactTasks contatoId={lead.contato_id} />}
            {scriptTab === "historico" && (
              <div>
                <h2 className="mb-3 font-bold text-text">{t("Calls")}</h2>
                {lead.historico.length === 0 ? (
                  <p className="text-sm text-text-muted">{t("No calls recorded yet.")}</p>
                ) : (
                  <ul className="flex flex-col gap-2 text-sm">
                    {[...lead.historico].reverse().map((h) => (
                      <li key={h.em} className="rounded-lg border border-border/60 px-3 py-2">
                        <p className="font-medium text-text">
                          {h.resultado && RESULTADOS[h.resultado] ? t(RESULTADOS[h.resultado].rotulo) : t("Connection")}
                        </p>
                        <p className="text-xs tabular-nums text-text-muted">{formatDateTime(h.em, language)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {removing && (
        <Dialog open onOpenChange={(isOpen) => !isOpen && setRemoving(false)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Remove from the queue?")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-text-muted">
              «{lead.titulo}» {t("leaves the queue and the lead is marked as lost in the pipeline. Nothing is deleted, and the history stays there.")}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRemoving(false)}>
                {t("Cancel")}
              </Button>
              <Button onClick={() => save.mutate("removido")} disabled={save.isPending} data-testid="confirmar-remocao">
                {t("Remove from the queue")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ContactTasks({ contatoId: contactId }: { contatoId: string | null }) {
  const t = useT();
  const language = useTagDeIdioma();
  const query = useQuery({
    enabled: !!contactId,
    queryKey: ["cold-call", "tarefas", contactId],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { id: string; title: string; due_date: string | null; status: string }[] }>(
          `/api/v1/tasks?contact_id=${contactId}`,
        )
      ).data,
  });
  const tasks = query.data ?? [];
  return (
    <div data-testid="tarefas-do-contato">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-bold text-text">{t("Tasks")}</h2>
        <Link href="/app/tasks" className="text-sm text-accent hover:underline">
          + {t("Add")}
        </Link>
      </div>
      {tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-8 text-center">
          <ListChecks size={26} className="text-text-muted" aria-hidden />
          <p className="text-sm font-medium text-text">{t("No tasks yet")}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {tasks.map((task) => (
            <li key={task.id} className="rounded-lg border border-border/60 px-3 py-2 text-text">
              {task.title}
              {task.due_date && <p className="text-xs text-text-muted">{formatDateTime(task.due_date, language)}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Phase = "pronta" | "discando" | "na-linha" | "encerrada";

interface CallState {
  fase: Phase;
  rotulo: string;
  segundos: number;
  viaCrm: boolean;
  motivo: string | null;
  ligar: () => Promise<void>;
  desligar: () => void;
  limpar: () => void;
}

/**
 * A single call: through the CRM voice channel when paired, otherwise through the
 * device's dialer.
 */
function useCallState(lead: Lead | null): CallState {
  const { data: voice, refetch: checkVoice } = useVoiceSessionStatus();
  const t = useT();
  const { call, startCall, hangUp, ultimoFim: lastEnd } = useVoiceCall();
  const viaCrm = caminhoDaLigacao(voice, lead?.contato_id, lead?.nao_ligar) === "crm";
  const [local, setLocal] = useState<{ inicio: number; fim: number | null } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const matchingCall = call && lead?.contato_id && call.contact_id === lead.contato_id ? call : null;
  const voiceStatus = matchingCall?.status;
  const voiceEnded = voiceStatus === "ended";

  let phase: Phase = "pronta";
  let label = "Ready to call";
  let clockStart: number | null = null;
  let clockEnd: number | null = null;
  if (matchingCall) {
    if (voiceEnded) {
      phase = "encerrada";
      label = "Call ended";
    } else if (matchingCall.answered_at) {
      phase = "na-linha";
      label = "On a call";
      clockStart = Date.parse(matchingCall.answered_at);
    } else {
      phase = "discando";
      label = "Discando...";
    }
  } else if (local) {
    clockStart = local.inicio;
    clockEnd = local.fim;
    phase = local.fim ? "encerrada" : "na-linha";
    label = local.fim ? "Call ended" : "Dialer open";
  }

  useEffect(() => {
    if (clockStart === null || clockEnd !== null) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [clockStart, clockEnd]);

  // Only for CRM calls: when using the device dialer, the phone itself plays the sound.
  const soundPhase = matchingCall ? phase : null;
  const previousPhase = useRef<Phase | null>(null);
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = soundPhase;
    if (soundPhase === "discando") return tocarDiscando();
    if (soundPhase === "na-linha" && before === "discando") tocarAtendeu();
  }, [soundPhase]);

    // The outcome arrives separately from the phase: the call row disappears as soon as it ends.
  const leadContactId = lead?.contato_id;
  useEffect(() => {
    if (!lastEnd || lastEnd.contact_id !== leadContactId) return;
    const ending = comoTerminou(lastEnd);
    if (ending === "recusada") {
      tocarRecusada();
      toast.error(t("The lead declined the call."));
    } else {
      tocarEncerrou();
      if (ending === "sem_resposta") toast(t("The phone rang and nobody answered."));
    }
    // One ending, one sound: changing the lead or language afterward must not play it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastEnd]);

  const seconds = clockStart === null ? 0 : Math.max(0, Math.floor(((clockEnd ?? now) - clockStart) / 1000));

  const dial = useCallback(async () => {
    if (!lead?.telefone || lead.nao_ligar) return;
    liberarSons();
    // Screen data may be stale: the SIM may have just connected, or the status
    // may not have returned yet. Check again before falling back to the dialer.
    let path = caminhoDaLigacao(voice, lead.contato_id, lead.nao_ligar);
    if (path !== "crm") {
      const { data: checked } = await checkVoice();
      path = caminhoDaLigacao(checked, lead.contato_id, lead.nao_ligar);
    }
    if (path === "indefinido") {
      toast.error(t("I couldn't confirm the voice channel. Try calling again."));
      return;
    }
    if (path === "crm" && lead.contato_id) {
      void Promise.resolve(startCall(lead.contato_id)).catch(showApiError);
      return;
    }
    // The `tel:` dialer bypasses the voice route: its rejection must apply here too.
    if (path !== "discador") return;
    setNow(Date.now());
    setLocal({ inicio: Date.now(), fim: null });
    const dialer = document.createElement("a");
    dialer.href = `tel:${lead.telefone}`;
    dialer.click();
    // `t` and `checkVoice` make no new decisions: the lead and status determine the call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead, startCall, voice]);

  const endCall = useCallback(() => {
    if (matchingCall) {
      void Promise.resolve(hangUp()).catch(showApiError);
      return;
    }
    setLocal((current) => (current ? { ...current, fim: Date.now() } : current));
  }, [matchingCall, hangUp]);

  const clear = useCallback(() => setLocal(null), []);

  return { fase: phase, rotulo: label, segundos: seconds, viaCrm, motivo: matchingCall?.end_reason ?? null, ligar: dial, desligar: endCall, limpar: clear };
}
