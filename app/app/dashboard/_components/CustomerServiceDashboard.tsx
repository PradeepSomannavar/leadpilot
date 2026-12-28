"use client";
import { useMemo, useState, type ComponentType } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { useAutomationEnabled } from "@/hooks/ai/useAutomaticActive";
import { useT } from "@/hooks/i18n/useT";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { apiClient } from "@/lib/api/client";
import { contactLabel, type NameableContact } from "@/lib/contacts/contact-label";
import {
  automationInControl,
  dashboardQueries,
  howLongAgo,
  buildColumns,
  type DashboardConversation,
} from "@/lib/inbox/customer-service-dashboard";
import {
  ArrowRight,
  ChatsCircle,
  CheckCircle,
  Clock,
  Kanban,
  PlugsConnected,
  Robot,
  Sparkle,
  Warning,
} from "@/lib/ui/icons";

interface Conversa extends DashboardConversation {
  last_message_preview: string | null;
  contacts?: (NameableContact & NonNullable<DashboardConversation["contacts"]>) | null;
}

interface RespostaDaLista {
  data: Conversa[];
  meta?: { has_more?: boolean };
}

type BoardFilter = "all" | "waiting" | "active" | "resolved";

function monogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function BentoMetric({
  icon: Icon,
  label,
  value,
  sublabel,
  progress,
  alert,
  href,
}: {
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  label: string;
  value: number;
  sublabel: string;
  progress?: number;
  alert?: boolean;
  href?: string;
}) {
  const card = (
    <div
      className={`group relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface p-5 transition-all ${
        href ? "hover:border-border-strong hover:shadow-xs" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-text-muted">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-surface-elevated text-text">
            <Icon size={15} aria-hidden />
          </span>
          <span className="text-[13px] font-medium">{label}</span>
        </div>
        {alert && value > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-accent-foreground">
            Needs attention
          </span>
        ) : href ? (
          <ArrowRight
            size={14}
            className="text-text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-text"
            aria-hidden
          />
        ) : null}
      </div>

      <div className="mt-5 flex items-baseline justify-between gap-3">
        <span className="font-mono text-3xl font-semibold tracking-tight text-text tabular-nums">
          {value}
        </span>
        <span className="truncate text-xs text-text-subtle">{sublabel}</span>
      </div>

      {progress !== undefined && (
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-surface-elevated">
          <div
            className="h-full rounded-full bg-text transition-all duration-300"
            style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
          />
        </div>
      )}
    </div>
  );

  return href ? (
    <Link href={href} className="block focus-visible:outline-none">
      {card}
    </Link>
  ) : (
    card
  );
}

function QuickActionTile({
  icon: Icon,
  title,
  description,
  href,
}: {
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  title: string;
  description: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3.5 rounded-xl border border-border bg-surface-elevated/45 px-4 py-3 transition-all hover:border-border-strong hover:bg-surface hover:shadow-xs"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text transition-colors group-hover:bg-accent group-hover:text-accent-foreground">
        <Icon size={17} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-text">{title}</p>
        <p className="truncate text-xs text-text-subtle">{description}</p>
      </div>
      <ArrowRight
        size={14}
        className="shrink-0 text-text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-text"
        aria-hidden
      />
    </Link>
  );
}

function ConversationColumn<C extends Conversa>({
  titulo,
  subtitulo,
  itens,
  destaque,
  vazio,
  tempo,
  rotulo,
  automaticoDaOrg,
  rotuloIA,
}: {
  titulo: string;
  subtitulo: string;
  itens: C[];
  destaque?: boolean;
  vazio: string;
  tempo: (c: C) => string;
  rotulo: (c: Conversa) => string;
  automaticoDaOrg: boolean | undefined;
  rotuloIA: string;
}) {
  return (
    <section className="flex max-h-[30rem] min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface md:max-h-none">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-text">{titulo}</h2>
          <p className="truncate text-[11.5px] text-text-subtle">{subtitulo}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums ${
            destaque && itens.length > 0
              ? "bg-accent text-accent-foreground"
              : "border border-border bg-surface-elevated text-text-muted"
          }`}
        >
          {itens.length}
        </span>
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto">
        {itens.length === 0 && (
          <li className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface-elevated text-text-subtle">
              <CheckCircle size={18} aria-hidden />
            </span>
            <p className="text-sm font-medium text-text-muted">{vazio}</p>
          </li>
        )}
        {itens.map((c) => {
          const name = rotulo(c);
          const isAi = automationInControl(c, automaticoDaOrg);
          return (
            <li key={c.id}>
              <Link
                href={`/app/inbox?id=${c.id}`}
                className="group flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-surface-elevated/60"
              >
                <span
                  aria-hidden
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface-elevated font-mono text-[11px] font-semibold text-text"
                >
                  {monogram(name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-medium text-text group-hover:underline group-hover:underline-offset-2">
                        {name}
                      </span>
                      {isAi && (
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-text-muted"
                          title={rotuloIA}
                        >
                          <Robot className="h-2.5 w-2.5" aria-hidden />
                          AI
                        </span>
                      )}
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[11px] tabular-nums ${
                        destaque ? "font-semibold text-text" : "text-text-subtle"
                      }`}
                    >
                      {tempo(c)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-text-muted">
                    {c.last_message_preview || "No message preview"}
                  </p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function CustomerServiceDashboard() {
  const t = useT();
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const { data: numeros } = useChannelSessions();
  const [numero, setNumero] = useState<string>("");
  const [filter, setFilter] = useState<BoardFilter>("all");

  const { data: automaticoDaOrg } = useAutomationEnabled();
  const fuso = activeOrg?.timezone;
  const consultas = dashboardQueries({ numero, automaticoDaOrg, fuso });

  const abertas = useQuery({
    queryKey: ["painel-de-atendimento", consultas.abertas],
    queryFn: () => apiClient.get<RespostaDaLista>(consultas.abertas),
    refetchInterval: 15_000,
    enabled: !!orgId,
  });
  const fila = useQuery({
    queryKey: ["painel-de-atendimento", consultas.fila],
    queryFn: () => apiClient.get<RespostaDaLista>(consultas.fila),
    refetchInterval: 15_000,
    enabled: !!orgId,
  });
  const encerradas = useQuery({
    queryKey: ["painel-de-atendimento", consultas.encerradas],
    queryFn: () => apiClient.get<RespostaDaLista>(consultas.encerradas),
    refetchInterval: 60_000,
    enabled: !!orgId,
  });
  const casos = useQuery({
    queryKey: ["painel-de-atendimento", "casos"],
    queryFn: () => apiClient.get<{ data: { open_count?: number } }>("/api/v1/ai/cases?status=open"),
    refetchInterval: 30_000,
    enabled: !!orgId,
  });

  const colunas = useMemo(
    () =>
      buildColumns(
        [...(abertas.data?.data ?? []), ...(fila.data?.data ?? []), ...(encerradas.data?.data ?? [])],
        fuso,
      ),
    [abertas.data, fila.data, encerradas.data, fuso],
  );
  const casosAbertos = casos.data?.data?.open_count ?? 0;
  const aiActiveCount = useMemo(
    () => colunas.emAtendimento.filter((c) => automationInControl(c, automaticoDaOrg)).length,
    [colunas.emAtendimento, automaticoDaOrg],
  );
  const aiSharePct =
    colunas.emAtendimento.length > 0
      ? Math.round((aiActiveCount / colunas.emAtendimento.length) * 100)
      : 0;
  const rotulo = (c: Conversa) => contactLabel(c.contacts, t);
  const rotuloIA = t("Automatic responding");
  const haTempo = (iso: string) => t("{tempo} ago").replace("{tempo}", howLongAgo(iso));
  const truncado = [abertas, fila, encerradas].some((lista) => lista.data?.meta?.has_more === true);

  const filterTabs: { id: BoardFilter; label: string; count: number }[] = [
    {
      id: "all",
      label: t("All columns"),
      count:
        colunas.aguardando.length + colunas.emAtendimento.length + colunas.atendidosHoje.length,
    },
    { id: "waiting", label: t("Awaiting"), count: colunas.aguardando.length },
    { id: "active", label: t("In progress"), count: colunas.emAtendimento.length },
    { id: "resolved", label: t("Served today"), count: colunas.atendidosHoje.length },
  ];

  return (
    <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col gap-6 overflow-y-auto pb-6">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
            <span>{t("Live operations")}</span>
          </div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-text">
            {t("Support dashboard")}
          </h1>
          <p className="text-[13.5px] text-text-muted">
            {t("Monitor AI agents, human queues, and resolved conversations in real time.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Number")}
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            className="h-9 min-w-0 max-w-full rounded-full border border-border bg-surface px-3.5 text-[13px] text-text transition-colors hover:border-border-strong focus:border-text focus:outline-none"
          >
            <option value="">{t("All numbers")}</option>
            {(numeros ?? []).map((n) => (
              <option key={n.id} value={n.id}>
                {channelLabel(n, t)}
              </option>
            ))}
          </select>

          <Link
            href="/app/inbox"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            <span>{t("Open inbox")}</span>
            <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
      </header>

      {/* Bento KPI Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <BentoMetric
          icon={Clock}
          label={t("Awaiting support")}
          value={colunas.aguardando.length}
          sublabel={colunas.aguardando.length > 0 ? t("Waiting for human") : t("All clear")}
          alert
        />
        <BentoMetric
          icon={Robot}
          label={t("In progress")}
          value={colunas.emAtendimento.length}
          sublabel={`${aiActiveCount} AI · ${aiSharePct}%`}
          progress={aiSharePct}
        />
        <BentoMetric
          icon={CheckCircle}
          label={t("Served today")}
          value={colunas.atendidosHoje.length}
          sublabel={t("Closed today")}
        />
        <BentoMetric
          icon={Warning}
          label={t("Open AI cases")}
          value={casos.isSuccess ? casosAbertos : 0}
          sublabel={t("Escalations & reviews")}
          alert={casosAbertos > 0}
          href="/app/ai/cases"
        />
      </div>

      {/* Quick Launchpad */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <QuickActionTile
          icon={ChatsCircle}
          title={t("Live Inbox")}
          description={t("Jump into WhatsApp chats")}
          href="/app/inbox"
        />
        <QuickActionTile
          icon={Kanban}
          title={t("Sales Pipeline")}
          description={t("Track deals & stages")}
          href="/app/kanban"
        />
        <QuickActionTile
          icon={Sparkle}
          title={t("AI Agents")}
          description={t("Prompts, voice & tools")}
          href="/app/ai/agents"
        />
        <QuickActionTile
          icon={PlugsConnected}
          title={t("Connections")}
          description={t("WhatsApp numbers & access")}
          href="/app/connections"
        />
      </div>

      {/* Segmented View Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div
          role="tablist"
          aria-label={t("Filter board columns")}
          className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-elevated/70 p-1"
        >
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-surface text-text shadow-2xs ring-1 ring-border"
                    : "text-text-muted hover:text-text"
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] text-text-subtle tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {truncado && (
          <p className="text-xs text-text-subtle">
            {t("Showing top 100 conversations per list.")}
          </p>
        )}
      </div>

      {(abertas.isError || fila.isError || encerradas.isError) && (
        <div className="rounded-xl border border-error/30 bg-error-bg px-4 py-3 text-sm text-error-fg">
          {t("We couldn't load the conversations right now.")}
        </div>
      )}

      {/* Live Conversation Columns */}
      <div
        className={`grid min-h-[24rem] flex-1 grid-cols-1 gap-4 ${
          filter === "all" ? "md:grid-cols-3" : "md:grid-cols-1"
        }`}
      >
        {(filter === "all" || filter === "waiting") && (
          <ConversationColumn
            titulo={t("Awaiting support")}
            subtitulo={t("Unassigned or handed off to team")}
            itens={colunas.aguardando}
            destaque
            vazio={t("Nobody waiting right now.")}
            rotulo={rotulo}
            automaticoDaOrg={automaticoDaOrg}
            rotuloIA={rotuloIA}
            tempo={(c) => t("waiting {tempo}").replace("{tempo}", howLongAgo(c.esperandoDesde))}
          />
        )}
        {(filter === "all" || filter === "active") && (
          <ConversationColumn
            titulo={t("In progress")}
            subtitulo={t("Active AI & team conversations")}
            itens={colunas.emAtendimento}
            vazio={t("No active conversations.")}
            rotulo={rotulo}
            automaticoDaOrg={automaticoDaOrg}
            rotuloIA={rotuloIA}
            tempo={(c) => (c.last_message_at ? haTempo(c.last_message_at) : "")}
          />
        )}
        {(filter === "all" || filter === "resolved") && (
          <ConversationColumn
            titulo={t("Served today")}
            subtitulo={t("Closed or resolved today")}
            itens={colunas.atendidosHoje}
            vazio={t("No conversations closed today yet.")}
            rotulo={rotulo}
            automaticoDaOrg={automaticoDaOrg}
            rotuloIA={rotuloIA}
            tempo={(c) => {
              const quando = c.service_closed_at ?? c.status_changed_at;
              return quando ? haTempo(quando) : "";
            }}
          />
        )}
      </div>
    </div>
  );
}
