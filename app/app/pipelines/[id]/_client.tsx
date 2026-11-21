"use client";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import { useBoard } from "@/hooks/kanban/useBoard";
import { useDensidadeDoQuadro } from "@/hooks/kanban/useDensidadeDoQuadro";

function formatError(err: unknown, t: (texto: string) => string): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const obj = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    if (typeof obj.message === "string") {
      const code = typeof obj.code === "string" ? ` [${obj.code}]` : "";
      return `${obj.message}${code}`;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return t("Unknown error");
    }
  }
  return String(err);
}
import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import { CalendarioDoFunil } from "@/components/kanban/CalendarioDoFunil";
import { ListaDoFunil } from "@/components/kanban/ListaDoFunil";
import { FilterBar } from "@/components/kanban/FilterBar";
import { BulkActionBar } from "@/components/kanban/BulkActionBar";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus } from "@/lib/ui/icons";
import type { LeadFilters } from "@/lib/kanban/filters";
import { applyFilters, filtersFromParams, filtersToParams } from "@/lib/kanban/filters";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import { categoriaDoMotivo } from "@/lib/leads/motivos-de-perda-do-funil";
import { hrefDaPaginaDoNegocio } from "@/lib/leads/pagina-do-negocio";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

/** AS TRÊS VISÕES DO FUNIL (#2770, #3172). */
type Visao = "quadro" | "calendario" | "lista";

/** A VISÃO PEDIDA NA URL (#3172, item 4 do CR). */
function visaoDoParam(bruto: string | null): Visao {
  return bruto === "lista" || bruto === "calendario" ? bruto : "quadro";
}

export function PipelinePageClient({
  pipelineId,
  initialName,
  role,
  funis,
  funilInicial,
  etapasIniciais,
}: {
  pipelineId: string;
  initialName: string;
  role: Role;
  /**
   * Os funis vivos da organização (`id` + `name`, na ordem da lista) — a MESMA
   * partição da tela de Funis.
   */
  funis: Array<{ id: string; name: string }>;
  /**
   * O FUNIL, da leitura leve — `crm_pipelines` menos os negócios (#3172, item 4
   * do CR).
   */
  funilInicial: Pipeline;
  /** As etapas vivas, na mesma leitura leve — a lista mostra o nome de cada uma. */
  etapasIniciais: Stage[];
}) {
  const t = useT();
  /** A VISÃO DO FUNIL (#2770, #3172, item 4 do CR). */
  const searchParams = useSearchParams();
  const visaoDaUrl = visaoDoParam(searchParams.get("visao"));
  const [visao, setVisao] = useState<Visao>(visaoDaUrl);
  /**
   * O ajuste de estado no RENDER quando a URL muda — o mesmo padrão que o
   * `NewLeadDialog` usa para o contato dele.
   */
  const [visaoDaUrlAnterior, setVisaoDaUrlAnterior] = useState(visaoDaUrl);
  if (visaoDaUrl !== visaoDaUrlAnterior) {
    setVisaoDaUrlAnterior(visaoDaUrl);
    setVisao(visaoDaUrl);
  }
  /** ⚠️ A LEITURA CARA SÓ QUANDO ELA É A RESPOSTA (#3172, item 4 do CR). */
  const { data, isLoading, error, pulses, realtimeStatus, seguranca } = useBoard(
    pipelineId,
    searchParams.get("lead"),
    // Funil arquivado só tem o quadro (#1298): com `?visao=lista` na URL a lista
    // não é desenhada, então a consulta do quadro não pode ficar desligada pela …
    { enabled: visao !== "lista" || funilInicial.is_archived === true },
  );
  const router = useRouter();
  const pathname = usePathname();
  /** O ENDEREÇO DA PÁGINA INTEIRA DO NEGÓCIO (#4151). */
  const hrefDoNegocio = useCallback(
    (leadId: string) => hrefDaPaginaDoNegocio(leadId, pathname, searchParams),
    [pathname, searchParams],
  );
  /** ⚠️ O FILTRO PEDIDO VALE ANTES DE A URL CHEGAR NELE. */
  const [pedido, setPedido] = useState<LeadFilters | null>(null);
  const urlAtual = searchParams.toString();
  const [urlAnterior, setUrlAnterior] = useState(urlAtual);
  if (urlAtual !== urlAnterior) {
    setUrlAnterior(urlAtual);
    setPedido(null);
  }
  const filters = useMemo(
    () => pedido ?? filtersFromParams(searchParams),
    [pedido, searchParams],
  );
  const setFilters = useCallback(
    (next: LeadFilters) => {
      const p = new URLSearchParams(filtersToParams(next));
      /**
       * A VISÃO ATRAVESSA A REESCRITA DO FILTRO: ela mora na mesma query string,
       * e `filtersToParams` monta a string do zero.
       */
      const visaoPedida = searchParams.get("visao");
      if (visaoPedida) p.set("visao", visaoPedida);
      const qs = p.toString();
      setPedido(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );
  /**
   * Trocar de visão ESCREVE na URL (#3172, item 4 do CR): é o que faz o
   * endereço da Lista ser compartilhável e sobreviver ao F5.
   */
  const mudarVisao = useCallback(
    (proxima: Visao) => {
      setVisao(proxima);
      const p = new URLSearchParams(searchParams.toString());
      if (proxima === "quadro") p.delete("visao");
      else p.set("visao", proxima);
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  /**
   * A densidade dos cards do quadro (issue #3461, item 2). Preferência de quem
   * olha, gravada no navegador — ver `useDensidadeDoQuadro` para por que não é …
   */
  const { compacta: cardsCompactos, alternar: alternarDensidade } = useDensidadeDoQuadro();

  /**
   * Motivo e categoria da perda (#1537): a categoria NÃO vem no lead — ela é
   * `settings.lost_reasons` do funil, que o payload do quadro já traz.
   */
  const categoriaDo = useMemo(() => {
    const settings = data?.pipeline.settings;
    return (motivo: string) => categoriaDoMotivo(motivo, settings);
  }, [data?.pipeline.settings]);
  const filteredLeads = data ? applyFilters(data.leads, filters, { categoriaDo }) : [];
  // NÃO é a conta do FilterBar: o seletor de filtro lista as três caixas
  // (`marcadoresDoCard`:
  const tagsDoQuadro = useMemo(
    () => [...new Set((data?.leads ?? []).flatMap((l) => l.tags))].sort(),
    [data?.leads],
  );

  /** FUNIL ARQUIVADO ABRE PARA OLHAR (#1298, item 1). */
  // O funil da leitura do servidor já diz se está arquivado: sem ele, o
  // "Novo negócio" e a `?visao=lista` apareceriam até o quadro carregar.
  const arquivado = (data?.pipeline ?? funilInicial).is_archived === true;
  /** Funil arquivado só tem o quadro em leitura: nem `?visao=lista` escapa. */
  const visaoEfetiva: Visao = arquivado ? "quadro" : visao;
  const nomeAtual = data?.pipeline.name ?? initialName;
  // Um funil só = nada para trocar: o seletor seria ruído permanente.
  const podeTrocar = funis.length > 1;

  return (
    <div
      // O QUADRO CABE NA TELA. A página rolava com a janela: o quadro media o
      // que media a coluna mais comprida, e a barra de rolagem horizontal ficava …
      className="flex h-[calc(100dvh-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] min-h-[28rem] flex-col gap-4"
      // OBSERVÁVEL de propósito, e é a razão de existir desta linha:
      data-realtime-status={realtimeStatus.toLowerCase()}
      // A rede de segurança fica OBSERVÁVEL pelo mesmo motivo do status do
      // canal:
      data-refetch-divergencias={seguranca.divergencias}
      data-refetch-em={seguranca.ultimaVerificacao ?? ""}
    >
      {/* `flex-col` no mobile: nome de funil comprido (é texto livre, sem
          limite curto) + botão na mesma linha sem quebra empurrava o botão pra
          fora da viewport em telas estreitas. De `sm:` pra cima volta a ser
          uma linha só, como sempre foi. */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/*
          O TÍTULO É O SELETOR. Com um funil só, `h1` puro (nada para trocar);
          com vários, o gatilho do `Select` veste o título e o `h1` real vai
          para `sr-only` — botão dentro de `h1` é HTML inválido, e sem o `h1`
          o leitor de tela perde o título da página. Trocar zera a query
          string: filtro de um funil aplicado no outro é resultado fantasma.
        */}
        <h1
          className={
            podeTrocar ? "sr-only" : "min-w-0 truncate text-2xl font-semibold tracking-tight"
          }
        >
          {nomeAtual}
        </h1>
        {podeTrocar && (
          <Select
            value={funis.some((f) => f.id === pipelineId) ? pipelineId : undefined}
            onValueChange={(id) => {
              if (id !== pipelineId) router.push(`/app/pipelines/${id}`);
            }}
          >
            <SelectTrigger
              aria-label={`${t("Switch pipeline")}: ${nomeAtual}`}
              data-testid="trocar-funil"
              className="h-auto w-auto max-w-full min-w-0 gap-1.5 border-0 bg-transparent p-0 text-2xl font-semibold tracking-tight shadow-none focus:ring-1 focus:ring-ring sm:max-w-[60%] [&>span]:truncate"
            >
              <SelectValue placeholder={nomeAtual} />
            </SelectTrigger>
            <SelectContent>
              {funis.map((f) => (
                <SelectItem key={f.id} value={f.id} data-testid={`trocar-funil-opcao-${f.id}`}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {/*
          AS ABAS DO FUNIL (#2770, #3172), ao lado do quadro. O seletor fica no
          cabeçalho e não dentro do conteúdo: quem troca de visão está mudando
          COMO olha o funil, e a pergunta é anterior a qualquer filtro ou card —
          é a mesma lógica do interruptor Lista/Calendário da tela de Tarefas.
          As três olham o MESMO funil e não discordam sobre quem está nele.

          A troca passa por `mudarVisao` e não por `setVisao`: a visão é da URL
          (#3172, item 4 do CR), e é o endereço que faz a aba ser alcançável sem
          passar pelo quadro.
        */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {/* A DENSIDADE DOS CARDS (issue #3461, item 2) mora AO LADO das abas
              da visão, e só no Quadro: é a mesma família de escolha ("como eu
              olho este funil"), mas ela não muda o que se vê — muda quanto cabe.
              Um interruptor (`aria-pressed`) e não um par de botões: são dois
              estados e o nome do controle é o estado que ele LIGA, que é a
              forma que o leitor de tela anuncia sem inventar vocabulário. */}
          {visao === "quadro" && (
            <Button
              variant="outline"
              size="sm"
              aria-pressed={cardsCompactos}
              title={t("Compact cards")}
              data-testid="densidade-do-quadro"
              onClick={alternarDensidade}
            >
              {t("Compact")}
            </Button>
          )}
          {/* Funil arquivado abre só no quadro, e o quadro é leitura (#1298):
              a Lista e o Calendário têm ações de negócio, e oferecê-las num
              funil que não recebe mais escrita seria a mesma promessa falsa
              que o "Novo negócio" apagado. Por isso as abas nem aparecem. */}
          {!arquivado && (
            <div className="flex items-center gap-0.5 rounded-md border bg-muted p-0.5">
              <button
                type="button"
                data-testid="visao-quadro"
                aria-pressed={visao === "quadro"}
                onClick={() => mudarVisao("quadro")}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  visao === "quadro"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("Board")}
              </button>
              <button
                type="button"
                data-testid="visao-lista"
                aria-pressed={visao === "lista"}
                onClick={() => mudarVisao("lista")}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  visao === "lista"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("List")}
              </button>
              <button
                type="button"
                data-testid="visao-calendario"
                aria-pressed={visao === "calendario"}
                onClick={() => mudarVisao("calendario")}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  visao === "calendario"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("Calendar")}
              </button>
            </div>
          )}
          {/* O portão do diálogo é a EXISTÊNCIA DE ETAPA, não a de quadro: numa
              tela aberta direto na Lista (#3172, item 4 do CR) não há quadro, e
              um botão apagado ao lado de uma lista que abriu seria dizer que a
              aba não funciona. As etapas vêm da leitura leve. */}
          {!arquivado && (
            <Button
              onClick={() => setNewOpen(true)}
              disabled={etapasIniciais.length === 0}
              className="shrink-0"
            >
              <Plus size={16} className="mr-2" /> {t("New deal")}
            </Button>
          )}
        </div>
      </header>
      {arquivado && (
        <p
          className="rounded-md border border-border bg-surface-elevated/40 p-3 text-sm leading-relaxed text-text-muted"
          data-testid="funil-arquivado-aviso"
        >
          {t(
            "This pipeline is archived: the board opens read-only, and nothing here saves until you unarchive it in Pipelines.",
          )}{" "}
          <Link href="/app/kanban" className="underline" data-testid="funil-arquivado-ir-para-funis">
            {t("Pipelines")}
          </Link>
        </p>
      )}
      {etapasIniciais.length > 0 && (
        <NewLeadDialog
          open={newOpen}
          onOpenChange={setNewOpen}
          pipelineId={pipelineId}
          stages={data?.stages ?? etapasIniciais}
          // #1751: o quadro é a lista que o diálogo confere ANTES de criar —
          // é ela que faz o aviso de negócio duplicado existir sem rede.
          leads={data?.leads ?? []}
          // #3038: os campos que a etapa exige são preenchidos no PRÓPRIO
          // formulário — a lista sai do `settings` que o quadro já tem em mãos. …
          settings={data?.pipeline.settings ?? funilInicial.settings}
        />
      )}
      <FilterBar
        filters={filters}
        onChange={setFilters}
        leads={data?.leads ?? []}
        settings={data?.pipeline.settings}
      />
      {visaoEfetiva === "lista" ? (
        /**
         * ⭐ A LISTA NÃO ESPERA O QUADRO (#3172, item 4 do CR) — e é por isso
         * que este ramo vem ANTES dos do quadro.
         */
        <ListaDoFunil
          pipelineId={pipelineId}
          pipeline={funilInicial}
          stages={etapasIniciais}
          filtros={filters}
        />
      ) : error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm">
          {t("I couldn't load this pipeline:")} {formatError(error, t)}
        </div>
      ) : isLoading || !data ? (
        <div className="flex flex-1 animate-pulse items-center justify-center text-muted-foreground">
          {t("Loading…")}
        </div>
      ) : visaoEfetiva === "calendario" ? (
        // A MESMA lista filtrada do quadro: as duas abas olham o mesmo funil,
        // e discordar sobre quem está nele seria pior do que não ter filtro.
        <CalendarioDoFunil
          pipelineId={pipelineId}
          pipeline={data.pipeline}
          stages={data.stages}
          leads={filteredLeads}
        />
      ) : (
        <KanbanBoard
          pipelineId={pipelineId}
          stages={data.stages}
          leads={filteredLeads}
          pulses={pulses}
          pipeline={data.pipeline}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          leadInicial={searchParams.get("lead")}
          hrefDoNegocio={hrefDoNegocio}
          podeRenomearEtapa={!arquivado && ROLE_RANK[role] >= ROLE_RANK.manager}
          denso={cardsCompactos}
          somenteLeitura={arquivado}
        />
      )}
      {!arquivado && (
        <BulkActionBar
          selectedIds={selectedIds}
          stages={data?.stages ?? []}
          pipelineId={pipelineId}
          vocabulary={data?.pipeline.vocabulary ?? null}
          tagsExistentes={tagsDoQuadro}
          onClear={() => setSelectedIds([])}
        />
      )}
    </div>
  );
}
