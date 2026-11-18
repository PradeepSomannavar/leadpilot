"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCases, type CaseListItem } from "@/hooks/ai/useCases";
import type { AvisoDeVazioDeCasos } from "@/lib/ai/cases/liberacao-de-casos";
import { STATUS_BADGE_VARIANT, STATUS_LABEL, tipoDeCasoLabel } from "@/lib/ai/case-copy";
import { CaretLeft, Robot } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { CaseDetail } from "./CaseDetail";

export function CaseList({
  heading,
  aviso = null,
}: {
  heading?: ReactNode;
  /**
   * Por que a fila está vazia quando NENHUM agente da organização pode abrir
   * caso (`lib/ai/cases/liberacao-de-casos`). `null` = a fila pode receber caso
   * e o vazio é o de sempre ("ainda não pediram"), que não se explica.
   */
  aviso?: AvisoDeVazioDeCasos | null;
} = {}) {
  const t = useT();
  const [tab, setTab] = useState<"open" | "resolved">("open");
  // Deep link: o aviso "um atendimento espera decisão" na Central manda para cá
  // com o id do caso. Sem isto ele abriria a LISTA, e quem clicou teria que
  // caçar de qual caso o aviso falava — um aviso que não leva ao seu assunto é
  // meio aviso. Só o valor INICIAL: clicar na lista continua mandando, e a URL
  // não vira estado a sincronizar.
  // `?.` porque o hook devolve null fora de um contexto de navegação (o que
  // acontece em teste e em render estático). Sem a guarda, a tela inteira
  // quebra com "Cannot read properties of null".
  const idDaUrl = useSearchParams()?.get("caso") ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(idDaUrl);
  const { data, isLoading } = useCases(tab);
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const selectedTrigger = useRef<HTMLButtonElement | null>(null);
  const hasOpenedDetail = useRef(false);

  useEffect(() => {
    if (selectedId !== null) {
      hasOpenedDetail.current = true;
      if (window.matchMedia?.("(max-width: 767px)").matches) backRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!hasOpenedDetail.current) return;
    hasOpenedDetail.current = false;
    const target = selectedTrigger.current?.isConnected ? selectedTrigger.current
      : listRef.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    target?.focus({ preventScroll: true });
  }, [selectedId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 md:gap-6">
      {heading ? <div className={cn("shrink-0", selectedId !== null && "hidden md:block")}>{heading}</div> : null}
      <div className="flex min-h-0 flex-1 gap-4 md:gap-6">
        <div ref={listRef} data-testid="case-list" className={cn("min-h-0 w-full flex-col gap-4 md:max-w-xs md:shrink-0", selectedId === null ? "flex" : "hidden md:flex")}>

          <Tabs value={tab} onValueChange={(v) => setTab(v as "open" | "resolved")}>
            <TabsList>
              <TabsTrigger value="open">{t("Open")}{data ? ` (${data.open_count})` : ""}</TabsTrigger>
              <TabsTrigger value="resolved">{t("Completed")}</TabsTrigger>
            </TabsList>
          </Tabs>

          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : !data || data.cases.length === 0 ? (
            aviso && tab === "open" ? (
              <VazioSemChave aviso={aviso} />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
                <Robot size={28} className="text-muted-foreground" aria-hidden />
                <p className="text-sm font-medium">
                  {tab === "open" ? t("No open cases") : t("No completed cases")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {tab === "open"
                    ? t(
                        'Cases show up here when a published agent with "Let the agent ask someone for a task and keep talking" turned on asks you for something. Conversations handed to a person go to the Inbox.',
                      )
                    : t("Completed, canceled, or transferred cases stay here.")}
                </p>
              </div>
            )
          ) : (
            <ul className="min-h-0 overflow-y-auto divide-y divide-border rounded-lg border border-border">
              {data.cases.map((c) => (
                <CaseRow
                  key={c.id}
                  item={c}
                  selected={c.id === selectedId}
                  onSelect={(trigger) => { selectedTrigger.current = trigger; setSelectedId(c.id); }}
                />
              ))}
            </ul>
          )}
        </div>

        <div data-testid="case-detail" role="region" aria-label={t("Case details")} className={cn("min-h-0 min-w-0 flex-1 flex-col gap-3", selectedId === null ? "hidden md:flex" : "flex")}>
          {selectedId !== null ? (
            <Button ref={backRef} variant="ghost" className="h-11 shrink-0 self-start md:hidden" onClick={() => setSelectedId(null)}>
              <CaretLeft size={18} aria-hidden />
              {t("Back to cases")}
            </Button>
          ) : null}
          <CaseDetail caseId={selectedId} />
        </div>
      </div>
    </div>
  );
}

/**
 * O VAZIO QUE EXPLICA — e que leva ao lugar onde se liga.
 *
 * O vazio de sempre ("Nenhum caso aberto" + quem abre caso) descreve um FUTURO
 * possível. Quando nenhum agente publicado tem a chave, esse futuro não existe:
 * nada vai aparecer por mais que se espere, e a frase vira promessa falsa. Aqui a tela diz o motivo e onde fica o botão —
 * o cartão “Pedir ajuda sem sair da conversa” do agente.
 *
 * Reusa `EmptyState` (o padrão do repo para vazio que explica e leva à
 * configuração, ver `app/app/kanban/_client.tsx`) em vez de inventar um
 * terceiro desenho.
 */
function VazioSemChave({ aviso }: { aviso: AvisoDeVazioDeCasos }) {
  const t = useT();

  const headline =
    aviso.motivo === "sem_agente"
      ? t("No agent configured yet")
      : aviso.motivo === "falta_publicar"
        ? t("The option to open cases is on, but the agent has not been published")
        : t("No agent in this organization is allowed to open cases");

  const subcopy =
    aviso.motivo === "sem_agente"
      ? t(
          "Cases are internal requests the AI agent opens when it runs into something only a person can resolve. Configure an agent so it can ask for help here.",
        )
      : aviso.motivo === "falta_publicar"
        ? t(
            "Turning the option on in the draft is not enough: the published version is the one that answers. Open the agent and publish the version so the AI can start asking for help here.",
          )
        : t(
            "This screen is empty because the option “Let the agent ask someone for a task and keep talking”, in the agent’s “Ask for help without leaving the conversation” card, is turned off — it comes off by default. Turn the option on and publish the version.",
          );

  // Sem link para quem a página do agente recusaria: papel `agent` vê Casos mas
  // não vê agente, e um botão que termina em 403 não é ajuda.
  const rotulo =
    aviso.href === null
      ? null
      : aviso.alvo === "lista"
        ? t("View the agents")
        : aviso.podeEditar
          ? t("Open the agent")
          : t("View the agent");

  return (
    <div data-testid="casos-sem-chave" className="flex flex-1 flex-col items-center justify-center">
      <EmptyState
        icon={Robot}
        headline={headline}
        subcopy={subcopy}
        primary={aviso.href !== null && rotulo !== null ? { label: rotulo, href: aviso.href } : undefined}
      />
      {aviso.podeEditar ? null : (
        <p className="-mt-6 max-w-sm text-center text-xs text-muted-foreground">
          {t("Only an organization administrator can turn this option on.")}
        </p>
      )}
    </div>
  );
}

function CaseRow({
  item,
  selected,
  onSelect,
}: {
  item: CaseListItem;
  selected: boolean;
  onSelect: (trigger: HTMLButtonElement) => void;
}) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const when = formatDistanceToNowStrict(new Date(item.opened_at), { addSuffix: true, locale: localeDaData });
  return (
    <li>
      <button
        type="button"
        onClick={(event) => onSelect(event.currentTarget)}
        aria-current={selected ? "true" : undefined}
        data-testid="case-item"
        className={cn(
          "flex w-full flex-col items-start gap-1 px-4 py-3 text-left transition-colors hover:bg-accent-soft",
          selected && "bg-accent-soft",
        )}
      >
        <div className="flex w-full items-center justify-between gap-2">
          <p className="truncate text-sm font-medium">{item.title}</p>
          <Badge variant={STATUS_BADGE_VARIANT[item.status]} className="shrink-0">
            {t(STATUS_LABEL[item.status])}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {/* O assunto vem ANTES do nome: quem tria a fila decide por ele, e o
              nome só importa depois de escolher o caso. */}
          {t(tipoDeCasoLabel(item.kind))} · {item.contact_name ?? t("Unnamed contact")} · {when}
        </p>
      </button>
    </li>
  );
}
