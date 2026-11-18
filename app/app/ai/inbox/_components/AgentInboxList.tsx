"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useState } from "react";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useAgentInbox,
  useDispararAcoesParadas,
  useResolveAllInboxItems,
  useUpdateInboxItem,
  type AgentInboxItem,
} from "@/hooks/ai/useAgentInbox";
import { kindLabel, SEVERITY_LABEL, type AgentInboxSeverity } from "@/lib/ai/agent-inbox-copy";
import { linkDePagamentoSeguro } from "@/lib/cobranca/link";
// Só o TIPO: o módulo é do servidor (logger); o literal abaixo é conferido contra ele.
import type { REF_DO_AVISO_DE_PARADA } from "@/lib/automation/parada-no-assistido";
import { Bell, Check } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { ApiError } from "@/lib/api/types";

const SEVERITY_VARIANT: Record<AgentInboxSeverity, "info" | "warning" | "error"> = {
  info: "info",
  warn: "warning",
  critical: "error",
};

/**
 * `podeDisparar`: quem pode disparar o que a automação segurou no modo assistido
 * (doc 301 = B) — `manager`, a régua da rota `runs/[runId]/disparar`.
 */
export function AgentInboxList({ canResolve, podeDisparar = false }: { canResolve: boolean; podeDisparar?: boolean }) {
  const t = useT();
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const { data: cachedData, error, isLoading, isError, refetch, isFetching, podeConsultar } = useAgentInbox(tab);
  const acessoNegado = error instanceof ApiError && (error.status === 401 || error.status === 403);
  const data = acessoNegado ? undefined : cachedData;
  const update = useUpdateInboxItem();
  const resolveAll = useResolveAllInboxItems();
  const disparar = useDispararAcoesParadas();

  /*
   * QUEM NÃO ALCANÇA A CENTRAL NÃO LÊ "NENHUM AVISO EM ABERTO" (issue #3147).
   *
   * A Central exige o papel `agent` (PAPEL_MINIMO_DA_CENTRAL, o mesmo que as três
   * rotas passam a `requireRole`). Para um `viewer` a consulta fica DESABILITADA
   * (`enabled`) e a API responderia 403 — então a tela não tinha dado nenhum e
   * caía no estado vazio, imprimindo uma frase FALSA: existem avisos abertos, o
   * papel é que não os alcança. A segurança estava certa; a frase é que mentia.
   *
   * O gate é `podeConsultar` — o MESMO booleano que desabilita a consulta, vindo
   * do hook —, e não uma segunda leitura de papel: duas fontes poderiam discordar
   * e a discordância recria o defeito. Ele é equivalente a PAPEL_MINIMO_DA_CENTRAL
   * porque `ai.inbox.view` mapeia para `agent` (ACTION_MIN_ROLE, AuthProvider).
   *
   * Sem as abas junto: as duas mostrariam a mesma frase (não há lista a alternar,
   * a leitura está desabilitada) e um controle que não controla nada é a mesma
   * família do defeito — a tela oferecendo o que ela não faz.
   */
  if (!podeConsultar) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
        <Bell size={28} className="text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">{t("The notification center is for the people who handle conversations")}</p>
        <p className="text-xs text-muted-foreground">
          {t(
            "Notifications are the assistant's requests for the people who handle conversations. If you need them, ask whoever administers the workspace to review your access.",
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as "open" | "resolved")}>
          <TabsList>
            <TabsTrigger value="open">
              {t("Open")}{data ? ` (${data.open_count})` : ""}
            </TabsTrigger>
            <TabsTrigger value="resolved">{t("Resolved")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {canResolve && tab === "open" && data && data.items.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={resolveAll.isPending}
            onClick={() => resolveAll.mutate()}
          >
            <Check size={14} aria-hidden />
            {t("Mark all resolved")}
          </Button>
        ) : null}
      </div>

      {isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4 text-sm">
          <p className="min-w-0 flex-1">{t(acessoNegado ? "Your access to notifications isn't available. Check your session and try again." : data ? "We couldn't update the notifications. The list below may be outdated." : "We couldn't load the notifications. Try again.")}</p>
          <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>{t("Try again")}</Button>
        </div>
      ) : null}
      {update.isError ? <p role="alert" className="text-sm text-destructive">{t("We couldn't update this notification. Try again.")}</p> : null}
      {disparar.isError ? <p role="alert" className="text-sm text-destructive">{t("Could not send. The notice stays open if nothing went out; read the reason in the automations activity.")}</p> : null}
      {/* O lote pode falhar depois de resolver PARTE dos avisos: a mensagem manda
          conferir a lista em vez de afirmar que nada mudou. Sem isto o clique em
          "Marcar todos resolvidos" não deixaria rastro nenhum quando errasse. */}
      {resolveAll.isError ? <p role="alert" className="text-sm text-destructive">{t("Couldn't resolve all notifications. Check the list and try again.")}</p> : null}

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : isError && !data ? null : !data || data.items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
          <Bell size={28} className="text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">
            {tab === "open" ? t("No open notifications") : t("No resolved notifications")}
          </p>
          <p className="text-xs text-muted-foreground">
            {tab === "open"
              ? t("When the assistant needs you, the notification appears here.")
              : t("Notifications you mark as resolved stay here.")}
          </p>
        </div>
      ) : (
        <>
        {tab === "open" ? (
          <p className="-mb-2 text-xs text-muted-foreground">
            {t("Most severe first; ties broken by most recent.")}
          </p>
        ) : null}
        <ul className="divide-y divide-border rounded-lg border border-border">
          {data.items.map((item) => (
            <InboxRow
              key={item.id}
              item={item}
              canResolve={canResolve}
              pending={update.isPending}
              onToggle={(status) => update.mutate({ id: item.id, status })}
              onDisparar={
                podeDisparar && item.ref_kind === ("automation_rule_run" satisfies typeof REF_DO_AVISO_DE_PARADA) && item.ref_id && item.status !== "resolved"
                  ? () => disparar.mutate(item.ref_id!)
                  : undefined
              }
              disparando={disparar.isPending}
            />
          ))}
        </ul>
        </>
      )}
    </div>
  );
}

function InboxRow({
  item,
  canResolve,
  pending,
  onToggle,
  onDisparar,
  disparando = false,
}: {
  item: AgentInboxItem;
  canResolve: boolean;
  pending: boolean;
  onToggle: (status: "open" | "resolved") => void;
  onDisparar?: () => void;
  disparando?: boolean;
}) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const when = formatDistanceToNowStrict(new Date(item.created_at), {
    addSuffix: true,
    locale: localeDaData,
  });
  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid="inbox-item">
      <Badge variant={SEVERITY_VARIANT[item.severity]} className="mt-0.5 shrink-0">
        {t(SEVERITY_LABEL[item.severity])}
      </Badge>
      <div className="min-w-0 flex-1 basis-48 break-words">
        {/* TÍTULO E CORPO SAEM COMO VIERAM — nunca por t().
            São LINHAS de `agent_inbox_items`, escritas pelo runtime no momento do
            evento e recheadas com dado de gente: nome do cliente, número, motivo do
            handoff, o que o operador cadastrou. É a mesma regra que já vale para nome
            de funil, rótulo de etapa e conteúdo de mensagem — e a mesma que o PR #600
            aplicou à Agenda. Passar isso pelo dicionário não traduz nada (a chave é a
            frase inteira, que nunca casa) e, quando casa, troca a palavra que a pessoa
            cadastrou por outra que ela não sabe procurar.
            O que continua traduzido é o que é NOSSO: severidade, rótulo do kind,
            orientação e rótulo do destino. */}
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-muted-foreground">
          {kindLabel(item.kind, t)} · {when}
        </p>
        {item.body ? <p className="mt-1 text-xs text-muted-foreground">{item.body}</p> : null}
        {item.destination.orientacao ? <p className="mt-2 text-xs text-muted-foreground">{t(item.destination.orientacao)}</p> : null}
        {item.destination.estado === "disponivel" ? (
          <Button asChild size="sm" variant="link" className="mt-1 h-auto whitespace-normal px-0 text-left max-md:min-h-11">
            <Link href={item.destination.href}>{t(item.destination.rotulo)}</Link>
          </Button>
        ) : null}
        {onDisparar ? (
          <Button size="sm" className="ml-3 mt-1" disabled={disparando} onClick={onDisparar}>
            {t("Send now")}
          </Button>
        ) : null}
        {linkDePagamentoSeguro(item.link_de_pagamento) ? (
          <Button asChild size="sm" className="ml-3 mt-1">
            <a href={linkDePagamentoSeguro(item.link_de_pagamento) ?? undefined} target="_blank" rel="noopener noreferrer">
              {t("Pay now")}
            </a>
          </Button>
        ) : null}
      </div>
      {canResolve ? (
        item.status === "resolved" ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => onToggle("open")}>
            {t("Reopen")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => onToggle("resolved")}>
            <Check size={14} aria-hidden />
            {t("Mark resolved")}
          </Button>
        )
      ) : null}
    </li>
  );
}
