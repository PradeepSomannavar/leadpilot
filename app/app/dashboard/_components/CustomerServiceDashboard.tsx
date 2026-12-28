"use client";
import { useMemo, useState } from "react";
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
import { ArrowRight, Robot } from "@/lib/ui/icons";

interface Conversa extends DashboardConversation {
  last_message_preview: string | null;
  contacts?: (NameableContact & NonNullable<DashboardConversation["contacts"]>) | null;
}

interface RespostaDaLista {
  data: Conversa[];
  meta?: { has_more?: boolean };
}

function MetricCard({
  label,
  value,
  hint,
  emphasis,
  href,
}: {
  label: string;
  value: number;
  hint: string;
  emphasis?: boolean;
  href?: string;
}) {
  const inner = (
    <div
      className={`group flex flex-col justify-between rounded-xl border border-border bg-surface p-4 transition-colors ${
        href ? "hover:border-border-strong hover:bg-surface-elevated/40" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium tracking-wide text-text-muted">{label}</span>
        {emphasis && value > 0 && (
          <span className="inline-block h-2 w-2 rounded-full bg-text" aria-hidden />
        )}
        {href && (
          <ArrowRight
            size={14}
            className="text-text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-text"
            aria-hidden
          />
        )}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <span className="font-mono text-2xl font-semibold tracking-tight text-text tabular-nums">
          {value}
        </span>
        <span className="truncate text-xs text-text-subtle">{hint}</span>
      </div>
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block focus-visible:outline-none">
        {inner}
      </Link>
    );
  }
  return inner;
}

function Coluna<C extends Conversa>({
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
    <section className="flex max-h-[30rem] min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface md:max-h-none">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface-elevated/50 px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold tracking-tight text-text">{titulo}</h2>
          <p className="truncate text-[11px] text-text-subtle">{subtitulo}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums ${
            destaque && itens.length > 0
              ? "bg-accent text-accent-foreground"
              : "border border-border bg-surface text-text-muted"
          }`}
        >
          {itens.length}
        </span>
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto">
        {itens.length === 0 && (
          <li className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-sm font-medium text-text-muted">{vazio}</p>
          </li>
        )}
        {itens.map((c) => {
          const isAi = automationInControl(c, automaticoDaOrg);
          return (
            <li key={c.id}>
              <Link
                href={`/app/inbox?id=${c.id}`}
                className="group block px-4 py-3.5 transition-colors hover:bg-surface-elevated/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[13.5px] font-medium text-text group-hover:underline group-hover:underline-offset-2">
                      {rotulo(c)}
                    </span>
                    {isAi && (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-text-muted"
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
                <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-text-muted">
                  {c.last_message_preview || "No message preview"}
                </p>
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
  const rotulo = (c: Conversa) => contactLabel(c.contacts, t);
  const rotuloIA = t("Automatic responding");
  const haTempo = (iso: string) => t("{tempo} ago").replace("{tempo}", howLongAgo(iso));
  const truncado = [abertas, fila, encerradas].some((lista) => lista.data?.meta?.has_more === true);

  return (
    <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col gap-5 overflow-y-auto md:h-[calc(100dvh-var(--faixas-de-cima,0px)-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] md:overflow-visible">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-text">
            {t("Support dashboard")}
          </h1>
          <p className="text-sm text-text-muted">
            {t("Live overview of AI and human conversations across your channels.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Number")}
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            className="h-9 min-w-0 max-w-full rounded-lg border border-border bg-surface px-3 text-sm text-text transition-colors hover:border-border-strong focus:border-text focus:outline-none"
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            <span>{t("Open inbox")}</span>
            <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label={t("Awaiting support")}
          value={colunas.aguardando.length}
          hint={colunas.aguardando.length > 0 ? t("Needs human reply") : t("Queue clear")}
          emphasis
        />
        <MetricCard
          label={t("In progress")}
          value={colunas.emAtendimento.length}
          hint={`${aiActiveCount} ${t("handled by AI")}`}
        />
        <MetricCard
          label={t("Served today")}
          value={colunas.atendidosHoje.length}
          hint={t("Resolved conversations")}
        />
        <MetricCard
          label={t("Open AI cases")}
          value={casos.isSuccess ? casosAbertos : 0}
          hint={t("Escalations & reviews")}
          emphasis={casosAbertos > 0}
          href="/app/ai/cases"
        />
      </div>

      {(abertas.isError || fila.isError || encerradas.isError) && (
        <div className="rounded-lg border border-error/30 bg-error-bg px-4 py-2.5 text-sm text-error-fg">
          {t("We couldn't load the conversations right now.")}
        </div>
      )}

      {truncado && (
        <p className="rounded-lg border border-border bg-surface-elevated/60 px-3.5 py-2 text-xs text-text-muted">
          {t(
            "There are more than 100 conversations in some list. Those waiting without an owner are the 100 that have waited longest; the rest are the 100 with the most recent message.",
          )}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:min-h-0 md:flex-1 md:grid-cols-3 md:grid-rows-[minmax(0,1fr)]">
        <Coluna
          titulo={t("Awaiting support")}
          subtitulo={t("Unassigned or handed off to team")}
          itens={colunas.aguardando}
          destaque
          vazio={t("Nobody waiting.")}
          rotulo={rotulo}
          automaticoDaOrg={automaticoDaOrg}
          rotuloIA={rotuloIA}
          tempo={(c) => t("waiting for {tempo}").replace("{tempo}", howLongAgo(c.esperandoDesde))}
        />
        <Coluna
          titulo={t("In progress")}
          subtitulo={t("Active AI & team conversations")}
          itens={colunas.emAtendimento}
          vazio={t("No conversation in progress.")}
          rotulo={rotulo}
          automaticoDaOrg={automaticoDaOrg}
          rotuloIA={rotuloIA}
          tempo={(c) => (c.last_message_at ? haTempo(c.last_message_at) : "")}
        />
        <Coluna
          titulo={t("Served today")}
          subtitulo={t("Closed or resolved today")}
          itens={colunas.atendidosHoje}
          vazio={t("Nothing closed today yet.")}
          rotulo={rotulo}
          automaticoDaOrg={automaticoDaOrg}
          rotuloIA={rotuloIA}
          tempo={(c) => {
            const quando = c.service_closed_at ?? c.status_changed_at;
            return quando ? haTempo(quando) : "";
          }}
        />
      </div>
    </div>
  );
}
