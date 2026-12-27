"use client";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import { useBoard } from "@/hooks/kanban/useBoard";
import { useBoardDensity } from "@/hooks/kanban/useBoardDensity";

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
import { PipelineCalendar } from "@/components/kanban/PipelineCalendar";
import { PipelineList } from "@/components/kanban/PipelineList";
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
import { reasonCategory } from "@/lib/leads/pipeline-loss-reasons";
import { dealPageHref } from "@/lib/leads/deal-page";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

type Visao = "quadro" | "calendario" | "lista";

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
  funis: Array<{ id: string; name: string }>;
  funilInicial: Pipeline;
  etapasIniciais: Stage[];
}) {
  const t = useT();
  const searchParams = useSearchParams();
  const visaoDaUrl = visaoDoParam(searchParams.get("visao"));
  const [visao, setVisao] = useState<Visao>(visaoDaUrl);
  const [visaoDaUrlAnterior, setVisaoDaUrlAnterior] = useState(visaoDaUrl);
  if (visaoDaUrl !== visaoDaUrlAnterior) {
    setVisaoDaUrlAnterior(visaoDaUrl);
    setVisao(visaoDaUrl);
  }
  const { data, isLoading, error, pulses, realtimeStatus, seguranca } = useBoard(
    pipelineId,
    searchParams.get("lead"),
    { enabled: visao !== "lista" || funilInicial.is_archived === true },
  );
  const router = useRouter();
  const pathname = usePathname();
  const hrefDoNegocio = useCallback(
    (leadId: string) => dealPageHref(leadId, pathname, searchParams),
    [pathname, searchParams],
  );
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
      const visaoPedida = searchParams.get("visao");
      if (visaoPedida) p.set("visao", visaoPedida);
      const qs = p.toString();
      setPedido(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );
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
  const { compacta: cardsCompactos, alternar: alternarDensidade } = useBoardDensity();

  const categoriaDo = useMemo(() => {
    const settings = data?.pipeline.settings;
    return (motivo: string) => reasonCategory(motivo, settings);
  }, [data?.pipeline.settings]);
  const filteredLeads = data ? applyFilters(data.leads, filters, { categoriaDo }) : [];
  // (`marcadoresDoCard`:
  const tagsDoQuadro = useMemo(
    () => [...new Set((data?.leads ?? []).flatMap((l) => l.tags))].sort(),
    [data?.leads],
  );

  const arquivado = (data?.pipeline ?? funilInicial).is_archived === true;
  const visaoEfetiva: Visao = arquivado ? "quadro" : visao;
  const nomeAtual = data?.pipeline.name ?? initialName;
  const podeTrocar = funis.length > 1;

  return (
    <div
      className="flex h-[calc(100dvh-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] min-h-[28rem] flex-col gap-4"
      data-realtime-status={realtimeStatus.toLowerCase()}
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
          leads={data?.leads ?? []}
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
        <PipelineList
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
        <PipelineCalendar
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
