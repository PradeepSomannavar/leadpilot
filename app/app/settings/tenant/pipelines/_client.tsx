"use client";

import { useT } from "@/hooks/i18n/useT";
import { useTaxasDasEtapas } from "@/hooks/pipelines/useWinRates";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import type { PipelineConfigPatch } from "@/lib/schemas/settings";
import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";
import {
  DIAS_MAXIMO_DO_RECORTE,
  DIAS_MINIMO_DO_RECORTE,
  DIAS_PADRAO_DO_RECORTE,
  diasDeRecorte,
} from "@/lib/kanban/recorte-de-encerrados";
import {
  buscarOpcoes,
  exportarOpcoesCsv,
  importarOpcoesCsv,
} from "@/lib/leads/campos-pesquisaveis";
import { atalhosDoFunil, motivoDaRecusaDoModelo, type AtalhoDoCard } from "@/lib/leads/atalhos-do-card";
import {
  DIAS_MAXIMO_PARA_REABRIR,
  DIAS_MINIMO_PARA_REABRIR,
  DIAS_PADRAO_PARA_REABRIR,
  diasParaReabrirPerdido,
} from "@/lib/leads/janela-do-perdido";
import { modoDeReabertura } from "@/lib/leads/reabertura";
import {
  categoriasEditaveisDoFunil,
  categoriasQueSobrevivemAoTexto,
  rotulosDaCaixaDeMotivos,
} from "@/lib/leads/motivos-de-perda-do-funil";
import { rotuloDoTipo } from "@/lib/schemas/rotulos-do-campo";
import { EditorDeAtalhos } from "./_atalhos-do-card";
import { useMoedaDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { MOEDA_PADRAO } from "@/lib/money";
import {
  camposDoFunilPatchSchema,
  customFieldSchema,
  MAX_CAMPOS_DO_NEGOCIO,
  type CustomFieldDef,
} from "@/lib/schemas/settings";
import {
  condicaoDeMostraSchema,
  condicoesDeclaradas,
  modoDeclarado,
  mostrarQuandoSchema,
  OPERADORES_DE_MOSTRA,
  type CondicaoDeMostra,
  type ModoDeCondicao,
  type MostrarQuando,
  type OperadorDeMostra,
} from "@/lib/schemas/mostrar-quando";
import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";
import { CaretDown, CaretUp, DragHandle, Plus, Trash } from "@/lib/ui/icons";
import { entradaDoInboxDeclarada } from "@/lib/leads/entrada-do-inbox";
import { RolagemDeChegada, type Chegada } from "@/lib/ui/rolagem-de-chegada";
import { AgentMappingSection, ancoraDoMapeamento } from "./_mapping";
import { StagesSection, ancoraDasEtapas } from "./_stages";
import { CategoriasDePerda } from "./_categorias-de-perda";

export interface PipelineRow {
  id: string;
  name: string;
  slug: string;
  vocabulary: Record<string, string> | null;
  settings: Record<string, unknown> | null;
  /** Opcional só para os testes; a página sempre manda (ver `ehFunilPadrao`). */
  is_default?: boolean;
  /** O funil de clientes (#0262): o servidor também lê `entrada_do_inbox` nele. */
  is_client_pipeline?: boolean;
}

/**
 * Os tipos de campo que esta tela oferece — DERIVADOS do schema, nunca
 * reescritos à mão.
 */
export const TIPOS_DE_CAMPO = customFieldSchema.shape.type.options;

/** Tipos cujo valor sai de uma lista fechada — são os que mostram o campo de opções. */
export function tipoTemOpcoes(tipo: CustomFieldDef["type"]): boolean {
  return tipo === "select" || tipo === "multiselect" || tipo === "searchable_select";
}

/** MOVE UM CAMPO DE LUGAR (#4043) — a única conta que o arrasto e as setas fazem. */
export function moverCampo(
  campos: CustomFieldDef[],
  de: number,
  para: number,
): CustomFieldDef[] {
  if (de === para) return campos;
  if (de < 0 || de >= campos.length) return campos;
  if (para < 0 || para >= campos.length) return campos;
  const next = [...campos];
  const [movido] = next.splice(de, 1);
  if (!movido) return campos;
  next.splice(para, 0, movido);
  return next;
}

/** Uma etapa do funil, do jeito que o editor de `obrigatorio_em` precisa ler. */
export interface EtapaDoFunil {
  id: string;
  name: string;
  is_archived: boolean;
  /**
   * Etapa de fechamento. Opcional porque o editor de `obrigatorio_em` (#1536)
   * não distingue fechamento de abertura — ele mostra TODAS as etapas, e a …
   */
  is_won?: boolean;
  is_lost?: boolean;
}

/**
 * O item do seletor da entrada do Inbox que significa "a primeira etapa do
 * funil" — o comportamento de sempre, e o valor que DESLIGA o ajuste (#3011).
 */
export const ENTRADA_DO_INBOX_PADRAO = "__primeira_etapa__";

/**
 * As etapas que PODEM receber a conversa nova (#3011): abertas, e nem ganho nem
 * perdido.
 */
export function etapasQueRecebemConversa(etapas: EtapaDoFunil[]): EtapaDoFunil[] {
  return etapas.filter((e) => !e.is_archived && e.is_won !== true && e.is_lost !== true);
}

/** A regra `obrigatorio_em` normalizada — NADA MARCADO É AUSÊNCIA, não `{}`. */
export function normalizaObrigatorioEm(
  regra: CustomFieldDef["obrigatorio_em"],
): CustomFieldDef["obrigatorio_em"] {
  const etapas = regra?.etapas ?? [];
  const aoGanhar = regra?.ao_ganhar === true;
  const aoPerder = regra?.ao_perder === true;
  if (etapas.length === 0 && !aoGanhar && !aoPerder) return undefined;
  return {
    ...(etapas.length > 0 ? { etapas } : {}),
    ...(aoGanhar ? { ao_ganhar: true } : {}),
    ...(aoPerder ? { ao_perder: true } : {}),
  };
}

/** Liga/desliga UMA etapa na regra do campo, sem mexer no resto da marca. */
export function comEtapa(
  regra: CustomFieldDef["obrigatorio_em"],
  etapaId: string,
  marcada: boolean,
): CustomFieldDef["obrigatorio_em"] {
  const etapas = new Set(regra?.etapas ?? []);
  if (marcada) etapas.add(etapaId);
  else etapas.delete(etapaId);
  return normalizaObrigatorioEm({ ...regra, etapas: [...etapas] });
}

/** Liga/desliga um dos dois gatilhos de FECHAMENTO (`ao_ganhar`/`ao_perder`). */
export function comGatilho(
  regra: CustomFieldDef["obrigatorio_em"],
  gatilho: "ao_ganhar" | "ao_perder",
  marcado: boolean,
): CustomFieldDef["obrigatorio_em"] {
  return normalizaObrigatorioEm({ ...regra, [gatilho]: marcado });
}

/** Valor do `<Select>` que significa "sem condição" (issue #2728). */
export const SEM_CONDICAO = "__sem_condicao__";

/** O `<Select>` de valor também precisa de item para "ainda não escolhi". */
export const SEM_VALOR_DA_CONDICAO = "__sem_valor_da_condicao__";

/**
 * O operador de UMA condição, resolvendo as DUAS formas em que ela pode estar
 * gravada: a da issue (`{campo, contem:
 */
export function operadorDaCondicao(condicao: CondicaoDeMostra | undefined): OperadorDeMostra {
  if (condicao?.operador) return condicao.operador;
  return OPERADORES_DE_MOSTRA.find((op) => condicao?.[op] !== undefined) ?? "igual";
}

/**
 * O valor de UMA condição como TEXTO: é o que o input devolve, é o que a pessoa
 * digita, e é o que `campoVisivel` compara (`"2"` e `2` casam na régua de …
 */
export function valorDaCondicao(condicao: CondicaoDeMostra | undefined): string {
  const valor =
    condicao?.operador !== undefined ? condicao?.valor : condicao?.[operadorDaCondicao(condicao)];
  return valor === undefined || valor === null ? "" : String(valor);
}

/**
 * Monta UMA condição de volta na forma GRAVÁVEL — a que `mostrarQuandoSchema`
 * valida.
 */
export function escreveMostrarQuando(
  condicao: CondicaoDeMostra | undefined,
  mudanca: { campo?: string; operador?: OperadorDeMostra; valor?: string },
): CondicaoDeMostra | undefined {
  const proximo = {
    campo: mudanca.campo ?? condicao?.campo ?? "",
    operador: mudanca.operador ?? operadorDaCondicao(condicao),
    valor: mudanca.valor ?? valorDaCondicao(condicao),
  };
  const campo = proximo.campo.trim();
  if (campo.length === 0) return undefined;
  // O item "ainda não escolhi" do seletor de valor não é valor: gravá-lo
  // deixava a condição completa casando com nada, e o campo sumia para sempre.
  const valor = proximo.valor === SEM_VALOR_DA_CONDICAO ? "" : proximo.valor.trim();
  return {
    campo,
    operador: proximo.operador,
    ...(valor.length > 0 ? { valor } : {}),
  };
}

/**
 * Monta o que se GRAVA a partir das linhas da tela (#4041): nenhuma condição é
 * ausência, UMA volta a ser a condição única de sempre (o formato do JSON …
 */
export function montaMostrarQuando(
  condicoes: CondicaoDeMostra[],
  modo: ModoDeCondicao,
): MostrarQuando | undefined {
  if (condicoes.length === 0) return undefined;
  if (condicoes.length === 1) return condicoes[0];
  return { modo, condicoes };
}

/** Escreve UMA linha da lista, sem tocar nas outras (#4041). */
export function escreveCondicaoNoIndice(
  bruta: MostrarQuando | undefined,
  indice: number,
  mudanca: { campo?: string; operador?: OperadorDeMostra; valor?: string },
): MostrarQuando | undefined {
  const condicoes = condicoesDeclaradas(bruta);
  const atual: CondicaoDeMostra = condicoes[indice] ?? { campo: "" };
  // `escreveMostrarQuando` devolve `undefined` para campo em branco (é a
  // regra da condição única);
  condicoes[indice] =
    escreveMostrarQuando(atual, mudanca) ?? {
      campo: (mudanca.campo ?? atual.campo ?? "").trim(),
      operador: mudanca.operador ?? operadorDaCondicao(atual),
      ...(mudanca.valor !== undefined &&
      mudanca.valor !== SEM_VALOR_DA_CONDICAO &&
      mudanca.valor.trim().length > 0
        ? { valor: mudanca.valor }
        : {}),
    };
  return montaMostrarQuando(condicoes, modoDeclarado(bruta));
}

/** Remove UMA linha da lista (#4041); a última que sobra some com a condição. */
export function removeCondicaoNoIndice(
  bruta: MostrarQuando | undefined,
  indice: number,
): MostrarQuando | undefined {
  const condicoes = condicoesDeclaradas(bruta).filter((_, j) => j !== indice);
  return montaMostrarQuando(condicoes, modoDeclarado(bruta));
}

/** Acrescenta uma linha em branco — o "+ condição" do editor (#4041). */
export function adicionaCondicao(bruta: MostrarQuando | undefined): MostrarQuando | undefined {
  const condicoes = condicoesDeclaradas(bruta);
  condicoes.push({ campo: "" });
  return montaMostrarQuando(condicoes, modoDeclarado(bruta));
}

/** Troca o modo da lista (#4041): "qualquer uma" ou "todas". */
export function escreveModoMostrarQuando(
  bruta: MostrarQuando | undefined,
  modo: ModoDeCondicao,
): MostrarQuando | undefined {
  const condicoes = condicoesDeclaradas(bruta);
  return montaMostrarQuando(condicoes, modo);
}

/**
 * A condição só grava quando está COMPLETA — o espelho exato de
 * `normalizaObrigatorioEm`:
 */
export function normalizaMostrarQuando(
  condicao: MostrarQuando | undefined,
): MostrarQuando | undefined {
  if (condicao === undefined) return undefined;
  if (mostrarQuandoSchema.safeParse(condicao).success) return condicao;
  const completas = condicoesDeclaradas(condicao).filter(
    (linha) => condicaoDeMostraSchema.safeParse(linha).success,
  );
  return montaMostrarQuando(completas, modoDeclarado(condicao));
}

/**
 * Os RÓTULOS cadastrados (issue #1537): `lost_reasons` aceita texto puro E
 * `{ label, categoria }`, e esta caixa é sempre rótulo — o objeto é guardado …
 */
function readLostReasons(settings: Record<string, unknown> | null): string[] {
  if (!settings) return [];
  const r = (settings as { lost_reasons?: unknown }).lost_reasons;
  if (!Array.isArray(r)) return [];
  return r
    .map((item) => (typeof item === "string" ? item : (item as { label?: unknown })?.label))
    .filter((v): v is string => typeof v === "string");
}

/** Rótulo → categoria gravada (issue #1537). Sem categoria é ausência, não "". */
function readCategorias(settings: Record<string, unknown> | null): Record<string, string> {
  const saida: Record<string, string> = {};
  if (!settings) return saida;
  const r = (settings as { lost_reasons?: unknown }).lost_reasons;
  if (!Array.isArray(r)) return saida;
  for (const item of r) {
    if (typeof item !== "object" || item === null) continue;
    const { label, categoria } = item as { label?: unknown; categoria?: unknown };
    if (typeof label === "string" && typeof categoria === "string" && categoria.trim()) {
      saida[label.trim()] = categoria.trim();
    }
  }
  return saida;
}


function readWonReasons(settings: Record<string, unknown> | null): string[] {
  const r = (settings as { won_reasons?: unknown } | null)?.won_reasons;
  return Array.isArray(r) ? r.filter((v): v is string => typeof v === "string") : [];
}
export function PipelinesClient({
  pipelines,
  etapas = {},
  podeEditarConfig,
  comandaDisponivel = false,
}: {
  pipelines: PipelineRow[];
  /**
   * As etapas de cada funil por id de funil — o que o editor de `obrigatorio_em`
   * oferece como "exigir ao entrar aqui".
   */
  etapas?: Record<string, EtapaDoFunil[]>;
  /** Vocabulário/custom fields são admin (a server action recusa o resto). */
  podeEditarConfig: boolean;
  /**
   * O módulo `financeiro` está instalado (#1907)? Sem ele não existe comanda, e o
   * interruptor "abrir comanda ao ganhar" some.
   */
  comandaDisponivel?: boolean;
}) {
  const t = useT();
  /** ⚠️ UM FUNIL ABERTO POR VEZ (#4083) — o estado mora na LISTA, não no card. */
  const [funilAberto, setFunilAberto] = useState<string | null>(() =>
    pipelines.length === 1 ? (pipelines[0]?.id ?? null) : null,
  );
  const [chegada, setChegada] = useState<ChegadaAoFunil | null>(null);
  /** A ÂNCORA ABRE O FUNIL QUE ELA APONTA. */
  useEffect(() => {
    const alvo = pipelines.find(
      (p) =>
        window.location.hash === `#${ancoraDasEtapas(p.id)}` ||
        window.location.hash === `#${ancoraDoMapeamento(p.id)}`,
    );
    if (!alvo) return;
    setFunilAberto(alvo.id);
    setChegada({ pipelineId: alvo.id, ancora: window.location.hash.slice(1), scrollY: window.scrollY });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ver ⚠️ acima: é leitura de chegada.
  }, []);
  if (pipelines.length === 0) {
    // ⚠️ NÃO PROMETA UM CAMINHO QUE NÃO EXISTE — nem NEGUE um que existe.
    return (
      <Card className="p-6 text-sm leading-relaxed text-muted-foreground" data-testid="sem-funil-configuracao">
        {t("You don't have any pipelines yet. Until you do, the agent answers normally, but it has nowhere to move anyone's card — there are no stages to move to.")}{" "}
        <Link href="/app/kanban" className="font-medium text-foreground underline underline-offset-2" data-testid="link-criar-funil">
          {t("Create the first one on the Pipelines screen")}
        </Link>
        {t(": it already comes with stages, and then it shows up here so you can pick the stage for each step.")}
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {pipelines.map((p) => (
        <CardDoFunil
          key={p.id}
          pipeline={p}
          etapas={etapas[p.id] ?? []}
          podeEditarConfig={podeEditarConfig}
          comandaDisponivel={comandaDisponivel}
          ehFunilPadrao={p.id === (pipelines.find((x) => x.is_default) ?? pipelines[0])?.id}
          aberto={funilAberto === p.id}
          aoAlternar={() => {
            // Quem mexeu no acordeão assumiu a tela: a chegada não rola mais.
            setChegada(null);
            setFunilAberto((aberto) => (aberto === p.id ? null : p.id));
          }}
        />
      ))}
      {chegada && <RolagemDoFunil {...chegada} aoTerminar={() => setChegada(null)} />}
    </div>
  );
}

type ChegadaAoFunil = Chegada & { pipelineId: string };

/** A CHEGADA PELA ÂNCORA DE UM FUNIL (#4083) — o mecanismo é `RolagemDeChegada`. */
function RolagemDoFunil({
  pipelineId,
  ...chegada
}: ChegadaAoFunil & { aoTerminar: () => void }) {
  const taxasChegando = useTaxasDasEtapas(pipelineId).isFetching;
  return <RolagemDeChegada {...chegada} esperando={taxasChegando} />;
}

/** O CARD DE UM FUNIL — e o editor dele SÓ MONTA QUANDO EXPANDIDO (issue #3176). */
function CardDoFunil({
  pipeline,
  etapas,
  podeEditarConfig,
  comandaDisponivel,
  ehFunilPadrao,
  aberto,
  aoAlternar,
}: {
  pipeline: PipelineRow;
  etapas: EtapaDoFunil[];
  podeEditarConfig: boolean;
  comandaDisponivel: boolean;
  ehFunilPadrao: boolean;
  /** Recolhido ou aberto — o estado é da LISTA (`PipelinesClient`), um por vez. */
  aberto: boolean;
  aoAlternar: () => void;
}) {
  const t = useT();
  const [editorAberto, setEditorAberto] = useState(false);
  // Monta na primeira vez que abre e fica montado: recolher só ESCONDE. Desmontar
  // apagaria em silêncio o que foi editado e ainda não salvo.
  const [editorMontado, setEditorMontado] = useState(false);
  const idDoCorpo = `corpo-do-funil-${pipeline.id}`;
  return (
    <Card className="space-y-6 p-6">
      {/* ─── O FUNIL RECOLHIDO, E O NOME É O BOTÃO (#4083) ──────────────────
          O pedido da comunidade foi literal: com ~10 funis a tela vira um rolo
          e cada um deveria vir FECHADO, abrindo um por vez. O modelo citado é o
          botão «Editar vocabulário e campos deste funil» logo abaixo — mesmo
          idioma de abrir/fechar desta tela: `aria-expanded` no controle,
          `CaretDown` girando e o corpo escondido com `hidden` (não desmontado:
          recolher não pode apagar rascunho de etapa em edição).

          O `<button>` fica DENTRO do `<h2>` (não o contrário): o título
          continua sendo título para o leitor de tela, o clique pega a faixa
          inteira do nome, e o nome acessível do botão é o próprio nome do funil
          — sem string nova para traduzir. Enter e Espaço vêm do elemento nativo.

          `hidden` no atributo, num wrapper SEM classe de display: `display:flex`
          de uma classe Tailwind venceria o `[hidden]` e o corpo continuaria à
          vista. O respiro entre etapas e mapeamento fica no `gap` do filho. */}
      <header className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto justify-start gap-2 whitespace-normal px-0 text-left text-base font-semibold hover:bg-transparent"
            aria-expanded={aberto}
            aria-controls={idDoCorpo}
            data-testid={`abrir-funil-${pipeline.id}`}
            onClick={aoAlternar}
          >
            {pipeline.name}
            <CaretDown
              size={14}
              aria-hidden
              className={aberto ? "rotate-180 transition-transform" : "transition-transform"}
            />
          </Button>
        </h2>
        <p className="text-xs text-muted-foreground">/{pipeline.slug}</p>
      </header>
      <div id={idDoCorpo} hidden={!aberto} data-testid={idDoCorpo}>
        <div className="flex flex-col gap-6">
          {/* As ETAPAS vêm primeiro, e a ordem é a do raciocínio de quem
              configura: primeiro o quadro existe do jeito da sua operação,
              depois se decide o que o assistente faz com ele. Invertido, a
              primeira coisa que o dono da clínica vê é um mapeamento sobre
              colunas de e-commerce que ele nem sabia que dava para trocar. */}
          <StagesSection pipelineId={pipeline.id} ancoraMapeamento={ancoraDoMapeamento(pipeline.id)} />
          <div className="border-t border-border pt-6">
            <AgentMappingSection pipelineId={pipeline.id} ancoraEtapas={ancoraDasEtapas(pipeline.id)} />
          </div>
        </div>
      </div>
      {podeEditarConfig && (
        <div className="space-y-4 border-t border-border pt-6">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={editorAberto}
            data-testid={`abrir-editor-${pipeline.id}`}
            onClick={() => {
              setEditorMontado(true);
              setEditorAberto((aberto) => !aberto);
            }}
          >
            <CaretDown
              size={14}
              aria-hidden
              className={editorAberto ? "mr-1 rotate-180" : "mr-1"}
            />
            {editorAberto
              ? t("Collapse")
              : t("Edit this pipeline's vocabulary and fields")}
          </Button>
          {editorMontado && (
            <div hidden={!editorAberto} data-testid={`area-do-editor-${pipeline.id}`}>
              <PipelineEditor
                pipeline={pipeline}
                etapas={etapas}
                comandaDisponivel={comandaDisponivel}
                ehFunilPadrao={ehFunilPadrao}
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** Quantas opções a lista aberta monta de cada vez (issue #3176). */
export const OPCOES_POR_PAGINA = 20;

/** Baixa um texto como arquivo `.csv`. */
function baixarCsv(nome: string, texto: string): void {
  const href =
    typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }))
      : `data:text/csv;charset=utf-8,${encodeURIComponent(texto)}`;
  const ancora = document.createElement("a");
  ancora.href = href;
  ancora.download = nome;
  ancora.click();
  if (href.startsWith("blob:")) URL.revokeObjectURL(href);
}

/** AS OPÇÕES DE UM CAMPO DE LISTA — RECOLHIDAS ATÉ ALGUÉM PEDIR (issue #3176). */
export function OpcoesDaLista({
  campo,
  indice,
  csv,
  aoMudarCsv,
  aoMudarOpcoes,
}: {
  campo: CustomFieldDef;
  /** Posição do campo no funil (1-based) — é o que distingue os campos nos testes. */
  indice: number;
  /** O texto CSV colado para ESTE campo; "Importar" o transforma em opções e o limpa. */
  csv: string;
  aoMudarCsv: (texto: string) => void;
  aoMudarOpcoes: (options: CustomFieldDef["options"]) => void;
}) {
  const t = useT();
  const [aberta, setAberta] = useState(false);
  const [termo, setTermo] = useState("");
  const [pagina, setPagina] = useState(1);
  const opcoes = campo.options ?? [];
  const apelidos = opcoes.reduce((soma, o) => soma + (o.aliases?.length ?? 0), 0);
  const pesquisavel = campo.type === "searchable_select";
  // A MESMA busca do autocompletar da ficha (`buscarOpcoes`): prefixo primeiro,
  // depois trecho, sem caixa, acento nem espaço a mais.
  const encontradas = aberta ? buscarOpcoes(opcoes, termo, opcoes.length) : [];
  const visiveis = encontradas.slice(0, pagina * OPCOES_POR_PAGINA);

  function importar() {
    if (csv.trim() === "") return;
    const r = importarOpcoesCsv(opcoes, csv);
    aoMudarOpcoes(r.opcoes);
    aoMudarCsv("");
    if (r.adicionadas.length > 0) {
      toast.success(
        `${r.adicionadas.length} ${t("options imported.")}` +
          (r.ignoradas.length > 0 ? ` ${r.ignoradas.length} ${t("already existed.")}` : ""),
      );
    } else {
      toast.info(t("No new options to import."));
    }
  }

  return (
    <div className="space-y-2 lg:col-span-4" data-testid={`opcoes-campo-${indice + 1}`}>
      <div className="flex flex-wrap items-center gap-2">
        {/* O RESUMO é o que a tela mostra no lugar das opções — e a contagem é
            o número que quem configura precisa ver de relance. */}
        <span className="text-xs text-muted-foreground" data-testid={`resumo-opcoes-${indice + 1}`}>
          {`${opcoes.length} ${t("options")}`}
          {apelidos > 0 ? ` · ${apelidos} ${t("aliases")}` : ""}
          {pesquisavel ? ` · ${t("Import CSV")} · ${t("Export CSV")}` : ""}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={aberta}
          aria-label={`${
            aberta ? t("Collapse the field list") : t("View and edit the field list")
          } ${indice + 1}`}
          data-testid={`abrir-opcoes-${indice + 1}`}
          onClick={() => setAberta((v) => !v)}
        >
          {aberta ? t("Collapse") : t("View options")}
        </Button>
      </div>
      {aberta && (
        <div
          className="space-y-2 rounded-md border border-border p-2"
          data-testid={`lista-opcoes-${indice + 1}`}
        >
          <Input
            type="search"
            className="h-8 text-xs"
            aria-label={`${t("Search options")} ${indice + 1}`}
            placeholder={t("Search")}
            value={termo}
            onChange={(e) => {
              setTermo(e.target.value);
              // Busca nova é lista nova: voltar para a primeira página é o que
              // mantém o resultado da busca à vista, e não no fim da anterior.
              setPagina(1);
            }}
          />
          <ul
            className="flex flex-col divide-y divide-border text-xs"
            data-testid={`opcoes-${indice + 1}`}
          >
            {visiveis.map((o) => (
              <li key={o.value} className="flex flex-wrap items-center gap-x-2 py-1">
                <span>{o.label}</span>
                <span className="text-muted-foreground">{o.value}</span>
                {o.aliases && o.aliases.length > 0 && (
                  <span className="text-muted-foreground">{o.aliases.join(" · ")}</span>
                )}
              </li>
            ))}
          </ul>
          {encontradas.length === 0 && (
            <p className="text-xs text-muted-foreground">{t("No option matches the search.")}</p>
          )}
          {encontradas.length > visiveis.length && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid={`mais-opcoes-${indice + 1}`}
              onClick={() => setPagina((p) => p + 1)}
            >
              {t("Show more options")}
            </Button>
          )}
          <Input
            className="h-8 text-xs"
            aria-label={`${t("Field options")} ${indice + 1}`}
            placeholder={t("Options, comma-separated")}
            value={opcoes.map((o) => o.label).join(", ")}
            onChange={(e) => {
              // SEM `.filter(Boolean)` aqui, de propósito. O item vazio do
              // fim é o que a vírgula acabou de criar, e ele precisa …
              const options = e.target.value
                .split(",")
                .map((s) => s.trimStart())
                .map((label) => {
                  const existente = opcoes.find(
                    (o) => label.trim() !== "" && o.label.trim() === label.trim(),
                  );
                  return existente ? { ...existente, label } : { value: label, label };
                });
              aoMudarOpcoes(options);
            }}
          />
          {pesquisavel && (
            /*
             * A IMPORTAÇÃO (#2521) — o CSV que a agência já tem (municípios do
             * IBGE, destinos, IATA):
             */
            <div className="flex items-start gap-2">
              <textarea
                aria-label={`${t("Import options (CSV)")} ${indice + 1}`}
                className="min-h-16 w-full rounded-md border border-border bg-transparent p-2 text-xs"
                placeholder={t("value,label,aliases — one option per line")}
                value={csv}
                onChange={(e) => aoMudarCsv(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`${t("Import field options")} ${indice + 1}`}
                onClick={importar}
              >
                {t("Import")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid={`exportar-opcoes-${indice + 1}`}
                onClick={() => baixarCsv(`${campo.key}.csv`, exportarOpcoesCsv(opcoes))}
              >
                {t("Export CSV")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PipelineEditor({
  pipeline,
  etapas,
  comandaDisponivel,
  ehFunilPadrao,
}: {
  pipeline: PipelineRow;
  etapas: EtapaDoFunil[];
  comandaDisponivel: boolean;
  /**
   * A ficha do contato lê as definições SÓ do funil padrão — a mesma régua de
   * `/api/v1/pipelines/default`:
   */
  ehFunilPadrao: boolean;
}) {
  const t = useT();
  // O tipo moeda diz a moeda da organização (« Moeda (EUR) »), não « (BRL) » em duro.
  const moeda = useMoedaDaOrgAtiva() ?? MOEDA_PADRAO;
  const v = pipeline.vocabulary ?? {};
  const [lead, setLead] = useState(v.lead ?? "Contact");
  const [deal, setDeal] = useState(v.deal ?? "Deal");
  const [won, setWon] = useState(v.won ?? "Won");
  const [lost, setLost] = useState(v.lost ?? "Lost");
  const [reasonsText, setReasonsText] = useState(readLostReasons(pipeline.settings).join(", "));
  const [wonReasonsText, setWonReasonsText] = useState(readWonReasons(pipeline.settings).join(", "));
  const [categorias, setCategorias] = useState<Record<string, string>>(() =>
    readCategorias(pipeline.settings),
  );
  /** AS CATEGORIAS DO FUNIL (#4437) — a lista que esta tela edita. */
  const [categoriasDoFunil, setCategoriasDoFunil] = useState<string[]>(() =>
    categoriasEditaveisDoFunil(pipeline.settings),
  );
  const [wonRequired, setWonRequired] = useState(
    (pipeline.settings as { won_reason_required?: unknown } | null)?.won_reason_required === true,
  );
  // A comanda do ganho (#1477): opt-in, e o PADRÃO é a chave ausente — só o
  // `true` explícito liga.
  const [comandaNoGanho, setComandaNoGanho] = useState(
    (pipeline.settings as { comanda_no_ganho?: unknown } | null)?.comanda_no_ganho === true,
  );
  const [retomaComoNovo, setRetomaComoNovo] = useState(
    modoDeReabertura(pipeline.settings) === "novo_negocio",
  );
  /**
   * REABRIR O NEGÓCIO PERDIDO RECENTE (#4076) — opção POR FUNIL, desligada por
   * padrão.
   */
  const diasParaReabrirRelidos = diasParaReabrirPerdido(pipeline.settings);
  const [reabrePerdido, setReabrePerdido] = useState(diasParaReabrirRelidos !== null);
  const [diasParaReabrir, setDiasParaReabrir] = useState(
    diasParaReabrirRelidos !== null
      ? String(diasParaReabrirRelidos)
      : String(DIAS_PADRAO_PARA_REABRIR),
  );
  // O recorte de encerrados antigos do quadro (#2995): opção POR FUNIL em
  // `settings.ocultar_encerrados_dias`, desligada por padrão.
  const diasRelidos = diasDeRecorte(pipeline.settings);
  const [ocultarEncerrados, setOcultarEncerrados] = useState(diasRelidos !== null);
  const [diasDosEncerrados, setDiasDosEncerrados] = useState(
    diasRelidos !== null ? String(diasRelidos) : String(DIAS_PADRAO_DO_RECORTE),
  );
  /**
   * A ENTRADA DAS CONVERSAS DO INBOX (#3011) — quantas fatias da tela o ajuste
   * tem.
   */
  const entradaInicial = entradaDoInboxDeclarada(pipeline.settings);
  const [entradaAtiva, setEntradaAtiva] = useState(entradaInicial.ativa);
  const [entradaEtapaId, setEntradaEtapaId] = useState<string | null>(entradaInicial.stage_id);
  // O texto CSV de importação de opções (#2521), por chave de campo — vive só
  // enquanto a pessoa cola; "Importar" o transforma em opções e o limpa.
  const [csvDeOpcoes, setCsvDeOpcoes] = useState<Record<string, string>>({});
  const [fields, setFields] = useState<CustomFieldDef[]>(camposDoFunil(pipeline.settings));
  /**
   * OS ATALHOS DO CARD (#3487) — os botões que abrem outro sistema com o dado
   * do cliente.
   */
  const atalhosIniciais = atalhosDoFunil(pipeline.settings);
  const [atalhos, setAtalhos] = useState<AtalhoDoCard[]>(atalhosIniciais);
  const [isPending, startTransition] = useTransition();

  /**
   * O SOLTAR DO ARRASTO (#4043) — traduz o `DropResult` para a MESMA conta das
   * setas (`moverCampo`). `destination` nulo é soltar fora da lista;
   */
  function aoSoltarCampo(resultado: DropResult) {
    const { source, destination } = resultado;
    if (!destination || destination.index === source.index) return;
    setFields((atuais) => moverCampo(atuais, source.index, destination.index));
  }

  function handleSave() {
    const ok: CustomFieldDef[] = [];
    for (const f of fields) {
      // O item vazio que a vírgula deixou no input segue vivo até aqui — é o
      // preço de NÃO descartá-lo durante a digitação (ver o `onChange` das …
      const limpo = tipoTemOpcoes(f.type)
        ? {
            ...f,
            options: (f.options ?? [])
              .map((o) => ({
                value: o.value.trim(),
                label: o.label.trim(),
                // Os APELIDOS da opção (#2521) sobrevivem ao salvar:
                ...(o.aliases && o.aliases.length > 0 ? { aliases: o.aliases } : {}),
              }))
              .filter((o) => o.label !== ""),
          }
        : f;
      // A regra de `obrigatorio_em` é normalizada AQUI, e não só durante a
      // digitação:
      const { obrigatorio_em: regraBruta, ...semRegra } = limpo;
      const regra = normalizaObrigatorioEm(regraBruta);
      const base = regra ? { ...semRegra, obrigatorio_em: regra } : semRegra;
      // A condição de exibição passa pela MESMA régua (#2728): meio montada é
      // ausência, e não um save recusado com a mensagem de um campo que a …
      const { mostrar_quando: condicaoBruta, ...semCondicao } = base;
      const condicao = normalizaMostrarQuando(condicaoBruta);
      const comCondicao = condicao ? { ...semCondicao, mostrar_quando: condicao } : semCondicao;
      const parsed = customFieldSchema.safeParse(comCondicao);
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]?.message ?? t("Invalid field."));
        return;
      }
      ok.push(parsed.data);
    }
    // A ORDEM É O PRÓPRIO ARRAY (#4043): a lista inteira vai no `fields` do
    // patch, na ordem da tela.
    const lista = camposDoFunilPatchSchema.safeParse(ok);
    if (!lista.success) {
      toast.error(lista.error.issues[0]?.message ?? t("Invalid field."));
      return;
    }
    const reasons = reasonsText
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    // #1537: motivo com categoria vira `{ label, categoria }`; sem categoria
    // continua string pura — formato que todo funil já tem e que o trigger …
    const motivosComCategoria = reasons.map((rotulo) => {
      const categoria = categorias[rotulo];
      return categoria ? { label: rotulo, categoria } : rotulo;
    });

    // #4437 — a lista de categorias só vai no patch quando MUDOU. Um funil que
    // ninguém tocou aqui continua sem a chave, e sem a chave vale a fábrica mais …
    const categoriasIniciais = categoriasEditaveisDoFunil(pipeline.settings);
    const categoriasMudaram =
      categoriasIniciais.length !== categoriasDoFunil.length ||
      categoriasIniciais.some((categoria, i) => categoria !== categoriasDoFunil[i]);

    const wonReasons = wonReasonsText
      .split(",")
      .map((s2) => s2.trim())
      .filter((s2) => s2.length > 0);

    // #2995 — o recorte de encerrados antigos do quadro: os dias vêm de um
    // campo de texto, e um número fora da faixa faria o schema recusar o save …
    const diasDigitados = Number(diasDosEncerrados.trim());
    if (
      ocultarEncerrados &&
      (!Number.isInteger(diasDigitados) ||
        diasDigitados < DIAS_MINIMO_DO_RECORTE ||
        diasDigitados > DIAS_MAXIMO_DO_RECORTE)
    ) {
      toast.error(t("Choose 1 to 3650 days to hide closed deals from the board."));
      return;
    }

    // #4076 — a JANELA do negócio perdido que volta a ser o mesmo card. A
    // mesma técnica do recorte acima:
    const diasDaReabertura = Number(diasParaReabrir.trim());
    if (
      reabrePerdido &&
      (!Number.isInteger(diasDaReabertura) ||
        diasDaReabertura < DIAS_MINIMO_PARA_REABRIR ||
        diasDaReabertura > DIAS_MAXIMO_PARA_REABRIR)
    ) {
      toast.error(
        t(
          "Choose 1 to 3650 days to reopen the lost deal when the contact writes again.",
        ),
      );
      return;
    }

    // OS ATALHOS DO CARD (#3487). A régua é a MESMA da gravação
    // (`modeloAceito`, via `motivoDaRecusaDoModelo`) e é aplicada aqui por dois …
    const semNome = atalhos.filter((a) => a.rotulo.trim() === "");
    if (semNome.length > 0) {
      toast.error(t("Give each card shortcut a name before saving."));
      return;
    }
    const comModeloRuim = atalhos.filter((a) => motivoDaRecusaDoModelo(a.url) !== null);
    if (comModeloRuim.length > 0) {
      toast.error(
        t("Fix the card shortcuts' address: only tel:, http:// and https:// are accepted."),
      );
      return;
    }

    const patch: PipelineConfigPatch = {
      vocabulary: { lead, deal, won, lost },
      fields: ok,
      lost_reasons: motivosComCategoria,
      ...(categoriasMudaram ? { lost_reason_categories: categoriasDoFunil } : {}),
      won_reasons: wonReasons,
      won_reason_required: wonRequired,
      comanda_no_ganho: comandaNoGanho,
      reabertura: retomaComoNovo ? "novo_negocio" : "mesmo_registro",
      // A ENTRADA DAS CONVERSAS DO INBOX (#3011) vai no MESMO patch, pela
      // MESMA porta de escrita do settings — a gravação no banco já existe …
      ...(entradaLigada || entradaInicial.ativa || entradaInicial.stage_id
        ? {
            entrada_do_inbox: {
              ativa: entradaLigada,
              ...(entradaEtapaId ? { stage_id: entradaEtapaId } : {}),
            },
          }
        : {}),
      ocultar_encerrados_dias: ocultarEncerrados ? diasDigitados : 0,
      // A REABERTURA DO PERDIDO RECENTE (#4076) pela MESMA porta de escrita do
      // settings. `0` é o desligado, e é o padrão de quem nunca configurou.
      reabrir_perdido_dias: reabrePerdido ? diasDaReabertura : 0,
      // OS ATALHOS DO CARD (#3487) vão no MESMO patch, pela MESMA porta de
      // escrita do settings.
      ...(atalhos.length > 0 || atalhosIniciais.length > 0 ? { atalhos } : {}),
    };
    startTransition(async () => {
      const r = await updatePipelineConfig(pipeline.id, patch);
      if (r.ok) toast.success(`${pipeline.name} ${t("updated.")}`);
      else if (r.error === "mfa_required") goToMfaChallenge();
      else toast.error(`${t("Error:")} ${r.error}`);
    });
  }


  const motivosDaCaixa = reasonsText
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  /** EDITAR A CAIXA CARREGA A CATEGORIA JUNTO (#4437). */
  const aoEditarMotivosDePerda = (novo: string) => {
    setCategorias((atual) =>
      categoriasQueSobrevivemAoTexto(
        rotulosDaCaixaDeMotivos(reasonsText),
        rotulosDaCaixaDeMotivos(novo),
        atual,
      ),
    );
    setReasonsText(novo);
  };

  // Quantos motivos usam cada categoria — a consequência de esconder, à vista
  // antes do clique (`_categorias-de-perda`). Lista pequena (teto de 50 motivos).
  const usoDasCategorias: Record<string, number> = {};
  for (const categoria of Object.values(categorias)) {
    usoDasCategorias[categoria] = (usoDasCategorias[categoria] ?? 0) + 1;
  }

  // Quem pode ser escolhido, o que está escolhido hoje, e o que fazer quando a
  // escolha deixou de valer.
  const etapasDeEntrada = etapasQueRecebemConversa(etapas);
  // "Ligado" é terceiro estado: sem etapa escolhida não há o que declarar —
  // um ajuste ligado apontando para lugar nenhum cairia na primeira etapa de …
  const entradaLigada = entradaAtiva && entradaEtapaId !== null;
  const etapaDeclarada = entradaInicial.stage_id;
  const declaradaVale = etapaDeclarada !== null && etapasDeEntrada.some((e) => e.id === etapaDeclarada);
  const escolhaPerdida = entradaInicial.ativa && !declaradaVale;
  const etapaForaDaLista = etapaDeclarada !== null && !declaradaVale;
  const nomeDaEtapaPerdida = etapaForaDaLista
    ? `${etapas.find((e) => e.id === etapaDeclarada)?.name ?? t("Stage removed")} (${t("unavailable")})`
    : "";

  return (
    <div className="space-y-4" data-testid={`editor-${pipeline.id}`}>
      <h3 className="text-sm font-semibold">{t("Vocabulary and fields")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("What this pipeline calls the card on screen (the Deal). E.g.: in a store, a Deal can be called an Order.")}
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="space-y-1">
          <Label className="text-xs">{t("Contact")}</Label>
          <Input value={lead} onChange={(e) => setLead(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t("Deal")}</Label>
          <Input value={deal} onChange={(e) => setDeal(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t("Won")}</Label>
          <Input value={won} onChange={(e) => setWon(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t("Lost")}</Label>
          <Input value={lost} onChange={(e) => setLost(e.target.value)} />
        </div>
      </div>

      <CategoriasDePerda
        categorias={categoriasDoFunil}
        emUso={usoDasCategorias}
        aoMudar={setCategoriasDoFunil}
        aoRenomear={(de, para) =>
          // Renomear a categoria carrega os motivos: sem isto o `categoria`
          // gravado apontaria para um nome que não existe mais na lista, e o …
          setCategorias((atual) =>
            Object.fromEntries(
              Object.entries(atual).map(([motivo, categoria]) => [
                motivo,
                categoria === de ? para : categoria,
              ]),
            ),
          )
        }
      />

      <div className="space-y-1">
        <Label className="text-xs">{t("Loss reasons (comma-separated)")}</Label>
        <Input
          aria-label={t("Loss reasons")}
          value={reasonsText}
          onChange={(e) => aoEditarMotivosDePerda(e.target.value)}
        />
        {/*
          #1537 — a categoria de CADA motivo, não um campo só: é ela que o
          relatório "Perdas" e o filtro do quadro agrupam. Só aparece para
          motivo já escrito na caixa de cima: a lista continua sendo texto e a
          ordem continua sendo a do texto; o que muda é que cada item ganhou
          um campo. `__sem__` porque o Select recusa value="".

          #4437 — as opções são as categorias DESTE funil (`categoriasDoFunil`),
          não a lista fixa do produto somada à categoria atual. A categoria
          atual continua entrando à parte para o caso em que ela foi escondida:
          o motivo que já a usa não pode abrir o menu com um valor que não está
          entre as opções (o Select cairia em branco e o próximo save apagaria
          o vínculo).
        */}
        {motivosDaCaixa.map((motivo) => {
          const opcoes = [
            ...new Set([
              ...categoriasDoFunil,
              ...(categorias[motivo] ? [categorias[motivo]] : []),
            ]),
          ];
          return (
            <div key={motivo} className="flex items-center gap-2">
              <span className="w-56 truncate text-xs text-muted-foreground">{motivo}</span>
              <Select
                value={categorias[motivo] ?? "__sem__"}
                onValueChange={(valor) =>
                  setCategorias((atual) => {
                    const proximo = { ...atual };
                    if (valor === "__sem__") delete proximo[motivo];
                    else proximo[motivo] = valor;
                    return proximo;
                  })
                }
              >
                <SelectTrigger
                  className="h-8 w-56 text-xs"
                  aria-label={`${t("Reason category")} ${motivo}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__sem__">{t("No category")}</SelectItem>
                  {opcoes.map((categoria) => (
                    <SelectItem key={categoria} value={categoria}>
                      {categoria}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        })}
      </div>

      <div className="space-y-1">
        <Label className="text-xs">{t("Win reasons (comma-separated)")}</Label>
        <Input value={wonReasonsText} onChange={(e) => setWonReasonsText(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          {t(
            "With no reasons registered, the win reason is free text. With the list, only what's on it is accepted.",
          )}
        </p>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={wonRequired}
            onChange={(e) => setWonRequired(e.target.checked)}
          />
          {t("Require a win reason when closing as won")}
        </label>
      </div>

      <div className="space-y-1">
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={retomaComoNovo}
            onChange={(e) => setRetomaComoNovo(e.target.checked)}
          />
          {t("A closed deal that comes back opens a new deal")}
        </label>
        <p className="text-xs text-muted-foreground">
          {t(
            "Off, dragging a lost or won deal to an open stage reopens the same deal. On, the closed deal stays as it is, and the board offers to create a new attempt with the same contact.",
          )}
        </p>
      </div>

      {/* ─── A REABERTURA DO PERDIDO RECENTE (#4076) ───────────────────────
          Quando o contato volta a escrever e o último negócio dele foi perdido
          MINUTOS antes, o nascimento do card criava um negócio novo vazio e o
          histórico comercial (descrição, campos, motivo da perda) ficava no
          card perdido. O autor da issue mediu 5 de 7 perdas virando card
          vazio em até 85 minutos, quase sempre por uma despedida.

          A opção é POR FUNIL e vem DESLIGADA: quem não ligar continua com o
          card novo de hoje. Dentro da janela, a conversa REABRE O MESMO card
          (mesmo id, status de volta a aberto, histórico intacto) — nada é
          copiado, nada é fundido. Fora da janela, segue como hoje: reabrir um
          perdido de meses atrás esconderia a rotatividade do funil.

          SÓ NO FUNIL QUE O MOTOR LÊ: a mensagem nasce no funil de entrada
          (`funilDeEntrada`), então num funil secundário a escolha seria salva e
          nunca usada — o mesmo motivo do bloco de `entrada_do_inbox` abaixo. A
          escolha de retomada (`novo_negocio`) vence esta: ela é a decisão do
          funil sobre "encerrado que volta", e as duas não podem valer juntas. */}
      {(pipeline.is_default === true || pipeline.is_client_pipeline === true) && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={reabrePerdido}
              onChange={(e) => setReabrePerdido(e.target.checked)}
            />
            {t("Reopen the lost deal when the contact writes again")}
          </label>
          <label className="flex flex-wrap items-center gap-2 text-xs">
            {t("Reopen a deal lost less than")}
            <Input
              type="number"
              min={DIAS_MINIMO_PARA_REABRIR}
              max={DIAS_MAXIMO_PARA_REABRIR}
              aria-label={t("Days to reopen the lost deal")}
              className="h-8 w-20 text-xs"
              disabled={!reabrePerdido}
              value={diasParaReabrir}
              onChange={(e) => setDiasParaReabrir(e.target.value)}
            />
            {t("days")}
          </label>
          <p className="text-xs text-muted-foreground">
            {t(
              "When on, a message from someone with a deal lost within this window reopens the SAME card, with the description, fields and loss reason intact — nothing is copied or merged. Outside the window, or when off, the conversation opens a new deal as it does today.",
            )}
          </p>
        </div>
      )}

      {/* ─── A ENTRADA DAS CONVERSAS DO INBOX (#3011) ─────────────────────
          O ajuste existia só no BANCO: a etapa declarada já valia, o fallback
          já era provado — e ninguém conseguia ligar, porque nenhum ponto da
          interface mandava a chave. A doutrina
          (`docs/doctrine/sistema-vivo.md`, invariante 6) pede tela para ver,
          tela para mudar e aviso visível quando falha; a issue #3011 pede a
          escolha na edição do funil.

          A escolha sai daqui no patch de `updatePipelineConfig` — a MESMA porta
          de escrita do resto do settings. A gravação no banco não é reescrita
          aqui: a tela só passa a mandar `entrada_do_inbox`.

          SÓ NO FUNIL QUE O SERVIDOR LÊ: `funilDeEntrada`
          (`lib/leads/nascimento-do-lead.ts`) consulta a chave apenas no funil
          `is_default` e no `is_client_pipeline`. Num funil secundário a escolha
          seria salva e nunca usada, e o aviso diria que as conversas caem numa
          etapa dele, onde elas não entram. Não é `ehFunilPadrao`: ele cai em
          `pipelines[0]` sem padrão, e o servidor ali devolve
          `sem_funil_de_entrada`. */}
      {(pipeline.is_default === true || pipeline.is_client_pipeline === true) && (
      <div className="space-y-1">
        <Label className="text-xs">{t("New Inbox conversations enter…")}</Label>
        <Select
          value={entradaLigada && entradaEtapaId ? entradaEtapaId : ENTRADA_DO_INBOX_PADRAO}
          onValueChange={(valor) => {
            if (valor === ENTRADA_DO_INBOX_PADRAO) {
              // DESLIGAR NÃO ESQUECE A ETAPA: o identificador fica no estado (e
              // vai no patch), então religar é um clique — não uma escolha nova.
              setEntradaAtiva(false);
              return;
            }
            setEntradaAtiva(true);
            setEntradaEtapaId(valor);
          }}
        >
          <SelectTrigger
            aria-label={t("Entry stage for Inbox conversations")}
            className="h-8 w-72 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ENTRADA_DO_INBOX_PADRAO}>
              {t("First pipeline stage (default)")}
            </SelectItem>
            {/* A etapa declarada que DEIXOU DE VALER continua na lista, marcada.
                Tirá-la da tela apagaria a escolha por baixo de quem a fez — e o
                admin não teria como ver onde ela apontava. Ela some no dia em
                que outra etapa é escolhida. */}
            {etapaForaDaLista && (
              <SelectItem value={etapaDeclarada!}>{nomeDaEtapaPerdida}</SelectItem>
            )}
            {etapasDeEntrada.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(
            "A new Inbox conversation becomes a card in this stage. With no choice, it's created in the pipeline's first stage — the usual behavior.",
          )}
        </p>
        {/* O AVISO VISÍVEL QUANDO FALHA: a etapa gravada deixou de valer e as
            conversas estão caindo na primeira etapa. O fallback do servidor
            já decide isso (e loga `logger.warn`); o que faltava era quem
            configurou FICAR SABENDO. */}
        {escolhaPerdida && (
          <p role="alert" className="text-xs font-medium text-amber-600 dark:text-amber-400">
            {etapaDeclarada === null
              ? t(
                  "No stage chosen: new conversations are entering the pipeline's first stage.",
                )
              : t(
                  "The chosen stage is no longer available (archived, deleted or closed): new conversations are entering the pipeline's first stage. Choose another one to decide again.",
                )}
          </p>
        )}
      </div>
      )}

      {/* ─── O RECORTE DE ENCERRADOS ANTIGOS (#2995) ──────────────────────
          O quadro traz TODO negócio não arquivado — ganhos e perdas de meses
          atrás inclusive — e num funil com histórico longo ele fica ilegível.
          A opção é POR FUNIL e vem DESLIGADA: quem não ligar continua vendo
          exatamente o que via. O corte é por DATA DE ENCERRAMENTO, e não por
          status: negócio aberto nunca sai (por antigo que seja) e encerrado sem
          data de encerramento fica — a data não existe, e inventá-la tiraria do
          quadro um negócio que ninguém sabe quando fechou. Vale só para o que a
          TELA mostra: nenhum negócio é apagado ou arquivado. */}
      <div className="space-y-1">
        <label className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={ocultarEncerrados}
            onChange={(e) => setOcultarEncerrados(e.target.checked)}
          />
          {t("Hide from the board deals closed more than")}
          <Input
            type="number"
            min={DIAS_MINIMO_DO_RECORTE}
            max={DIAS_MAXIMO_DO_RECORTE}
            aria-label={t("Days closed before hiding from the board")}
            className="h-8 w-20 text-xs"
            disabled={!ocultarEncerrados}
            value={diasDosEncerrados}
            onChange={(e) => setDiasDosEncerrados(e.target.value)}
          />
          {t("days")}
        </label>
        <p className="text-xs text-muted-foreground">
          {t(
            "Open deals are never hidden, and closed deals without a close date stay on the board. Nothing is deleted or archived: turning off the option brings them all back.",
          )}
        </p>
      </div>

      {/* ─── A COMANDA DO GANHO (#1477) ───────────────────────────────
          Porta do consumidor de `lead.won`. Desligada por padrão, pela régua
          de `docs/doctrine/extensoes.md`: quem não ativar continua com a
          operação inteira, e em loja com checkout o valor do negócio não é
          conta a receber. Sem o módulo `financeiro` instalado (#1907) não
          há comanda, e o interruptor some; o valor salvo no funil fica como
          está, e o consumidor também confere o módulo. */}
      {comandaDisponivel && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={comandaNoGanho}
              onChange={(e) => setComandaNoGanho(e.target.checked)}
            />
            {t("Open a service order when a deal is won in this pipeline")}
          </label>
          <p className="text-xs text-muted-foreground">
            {t(
              "Off, winning doesn't touch the finance side: a checkout store, an infoproduct and a real-estate shop don't live on accounts receivable. On, dragging to the winning stage and the Win button open a service order with the deal's value and contact.",
            )}
          </p>
        </div>
      )}

      {/* ─── OS ATALHOS DO CARD (#3487) ───────────────────────────────
          Botões que abrem outro sistema com o dado do cliente: `tel:` para o
          softphone do PABX (o caso que o telefone como texto não resolve), e
          `https://…?cliente={{erp_id}}` para o app de pedidos. A configuração
          mora no `settings` do funil, como os motivos de perda e os campos —
          nada de tabela nova. O esquema é validado ao salvar (`refine` no
          `pipelineConfigPatchSchema`) e de novo ao renderizar no card. */}
      <EditorDeAtalhos valor={atalhos} onChange={setAtalhos} />

      <div className="space-y-2">
        <Label className="text-xs">{t("Lead fields in this pipeline")}</Label>
        <p className="text-xs text-muted-foreground">
          {t("They appear in the deal's file. In the follow-up, you choose which field to save the reply to.")}
        </p>
        {/* ─── A ORDEM DOS CAMPOS (#4043) ──────────────────────────────────
            A ordem que o card, o dossiê e o formulário de novo negócio mostram É
            a ordem deste array, e `handleSave` regrava a lista inteira: mudar a
            ordem aqui não encosta em chave nem em valor já gravado, porque
            `crm_leads.custom_fields` é lido POR CHAVE.

            O arrasto é o mesmo desenho das respostas rápidas (#3244, com
            `@hello-pangea/dnd`, que já é dependência) e as setas existem porque
            arrastar sozinho exclui quem usa teclado. Os dois caminhos chamam a
            MESMA `moverCampo` — o `DropResult` só diz de qual índice para qual.

            Agrupar os campos em SEÇÕES recolhíveis (item 2 da issue) fica para
            outra fatia: muda o formato de `settings.fields` e é lido no card, no
            dossiê e no follow-up. */}
        <p className="text-xs text-muted-foreground">
          {t(
            "Drag by the handle, or use the arrows, to change the order in which fields appear on the card.",
          )}
        </p>
        {/* `lg:` e não `md:` (#3099): com a barra lateral aberta, a 768px sobram ~380px
            para a linha, e a coluna de 13rem deixava Chave e Rótulo com 46px. Abaixo de
            1024px os campos empilham, como no celular. Os `col-span-4` dos blocos de
            dentro seguem o MESMO corte: um `md:col-span-4` sozinho cria quatro colunas
            implícitas e devolve a linha espremida, mesmo sem o template.

            Os invólucros do arrasto ficam alinhados com a LINHA, sem reindentar as
            ~400 linhas de dentro: este arquivo é compartilhado com outras frentes e
            um diff de formatação aqui já queimou uma PR. */}
        <DragDropContext onDragEnd={aoSoltarCampo}>
          <Droppable droppableId="campos-do-funil">
            {(lista) => (
        <div ref={lista.innerRef} {...lista.droppableProps} className="space-y-2">
        {fields.map((f, i) => {
          // As condições DESTE campo como linhas de tela (#4041): o JSON antigo
          // (uma condição) vira uma linha só, e o campo sem condição ganha a …
          const condicoesDoCampo = condicoesDeclaradas(f.mostrar_quando);
          const linhas: CondicaoDeMostra[] =
            condicoesDoCampo.length > 0 ? condicoesDoCampo : [{ campo: "" }];
          return (
          <Draggable key={`${f.key}-${i}`} draggableId={`campo-${i}`} index={i}>
          {(arrastavel, instantaneo) => (
          <div
            ref={arrastavel.innerRef}
            {...arrastavel.draggableProps}
            className={`grid gap-2 rounded-md border border-border p-2 lg:grid-cols-[1fr_1fr_13rem_auto]${
              instantaneo.isDragging ? " shadow-md ring-1 ring-accent/40" : ""
            }`}
            data-testid={`campo-${i + 1}`}
          >
            {/* A alça e as duas setas. A ordem de leitura importa: a alça é o
                primeiro alvo, e os botões dizem em VOZ ALTA para onde o campo
                vai — quem usa leitor de tela não arrasta. */}
            <div className="flex items-center gap-1 lg:col-span-4">
              <span
                {...arrastavel.dragHandleProps}
                aria-label={`${t("Drag to reorder")} ${f.label || f.key || i + 1}`}
                data-testid={`arrastar-campo-${i + 1}`}
                className="shrink-0 cursor-grab text-muted-foreground"
              >
                <DragHandle />
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`${t("Move up")} «${f.label || f.key || i + 1}»`}
                data-testid={`subir-campo-${i + 1}`}
                disabled={i === 0}
                onClick={() => setFields(moverCampo(fields, i, i - 1))}
              >
                <CaretUp size={14} aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`${t("Move down")} «${f.label || f.key || i + 1}»`}
                data-testid={`descer-campo-${i + 1}`}
                disabled={i === fields.length - 1}
                onClick={() => setFields(moverCampo(fields, i, i + 1))}
              >
                <CaretDown size={14} aria-hidden />
              </Button>
            </div>
            <Input
              aria-label={`${t("Field key")} ${i + 1}`}
              placeholder={t("key (address)")}
              value={f.key}
              onChange={(e) => {
                const next = [...fields];
                next[i] = { ...f, key: e.target.value };
                setFields(next);
              }}
            />
            <Input
              aria-label={`${t("Field label")} ${i + 1}`}
              placeholder={t("Label (Address)")}
              value={f.label}
              onChange={(e) => {
                const next = [...fields];
                next[i] = { ...f, label: e.target.value };
                setFields(next);
              }}
            />
            <Select
              value={f.type}
              onValueChange={(type) => {
                const next = [...fields];
                next[i] = { ...f, type: type as CustomFieldDef["type"] };
                setFields(next);
              }}
            >
              <SelectTrigger
                aria-label={`${t("Field type")} ${i + 1}`}
                title={rotuloDoTipo(f.type, t, moeda)}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIPOS_DE_CAMPO.map((tipo) => (
                  <SelectItem key={tipo} value={tipo}>
                    {rotuloDoTipo(tipo, t, moeda)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`${t("Remove field")} ${f.label || i + 1}`}
              onClick={() => setFields(fields.filter((_, j) => j !== i))}
            >
              <Trash size={14} aria-hidden />
            </Button>
            {tipoTemOpcoes(f.type) && (
              <OpcoesDaLista
                campo={f}
                indice={i}
                csv={csvDeOpcoes[f.key] ?? ""}
                aoMudarCsv={(texto) => setCsvDeOpcoes((atual) => ({ ...atual, [f.key]: texto }))}
                aoMudarOpcoes={(options) => {
                  const next = [...fields];
                  next[i] = { ...f, options };
                  setFields(next);
                }}
              />
            )}
            {/* ── LISTA PESQUISÁVEL (#2521) ────────────────────────────────
                A válvula "permitir valor novo" e, logo abaixo, o RESUMO com a
                lista recolhida. A caixa de importação CSV e a leitura das
                opções moraram aqui até o #3176 e agora vivem DENTRO do bloco
                recolhido: o que a tela monta antes de a pessoa pedir é o
                resumo, nunca as opções. */}
            {f.type === "searchable_select" && (
              <div className="space-y-1 lg:col-span-4">
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    aria-label={`${t("Allow new value")} ${i + 1}`}
                    checked={f.allow_new === true}
                    onChange={(ev) => {
                      const next = [...fields];
                      next[i] = { ...f, allow_new: ev.target.checked };
                      setFields(next);
                    }}
                  />
                  {t("Allow new value (outside the list)")}
                </label>
                {/* ── MÚLTIPLA ESCOLHA (#3182) ────────────────────────────────
                    O modo múltiplo da lista pesquisável: o campo grava uma
                    LISTA de valores canônicos e a ficha mostra os escolhidos
                    como chips. Sem esta tela a chave nasceria no schema e
                    ninguém conseguiria ligá-la (#1536 foi o mesmo defeito, com
                    o `obrigatorio_em`). Desmarcar APAGA a chave: o funil que
                    ninguém tocou continua idêntico ao de antes. */}
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    aria-label={`${t("Allow multiple choices")} ${i + 1}`}
                    checked={f.multiple === true}
                    onChange={(ev) => {
                      const next = [...fields];
                      // `false` some da definição: desmarcar não deixa uma
                      // chave morta no settings — vale para o valor único …
                      const { multiple: _apagado, ...semMultiplo } = f;
                      next[i] = ev.target.checked
                        ? { ...f, multiple: true }
                        : (semMultiplo as CustomFieldDef);
                      setFields(next);
                    }}
                  />
                  {t("Allow multiple choices")}
                </label>
              </div>
            )}
            {/* ── QUANDO ESTE CAMPO OBRIGA (issue #1536) ────────────────────
                O `obrigatorio_em` nasceu no schema sem nenhuma tela: quem
                operava não conseguia ligar a régua principal do PR. As três
                marcas são as que `campoExigidoNoDestino` lê — etapas de
                entrada, `ao_ganhar` e `ao_perder` — e nada mais, para a tela
                não prometer gatilho que o servidor não pergunta. */}
            <div className="space-y-1 lg:col-span-4">
              <p className="text-xs font-medium">{t("Require it to be filled in:")}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {etapas.map((e) => (
                  <label key={e.id} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      aria-label={`${t("Require at")} ${e.name} — ${f.label || i + 1}`}
                      checked={f.obrigatorio_em?.etapas?.includes(e.id) ?? false}
                      onChange={(ev) => {
                        const next = [...fields];
                        next[i] = {
                          ...f,
                          obrigatorio_em: comEtapa(f.obrigatorio_em, e.id, ev.target.checked),
                        };
                        setFields(next);
                      }}
                    />
                    {e.name}
                    {e.is_archived ? ` (${t("archived")})` : ""}
                  </label>
                ))}
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label={`${t("When won")} — ${f.label || i + 1}`}
                    checked={f.obrigatorio_em?.ao_ganhar === true}
                    onChange={(ev) => {
                      const next = [...fields];
                      next[i] = {
                        ...f,
                        obrigatorio_em: comGatilho(f.obrigatorio_em, "ao_ganhar", ev.target.checked),
                      };
                      setFields(next);
                    }}
                  />
                  {t("When won")}
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label={`${t("When lost")} — ${f.label || i + 1}`}
                    checked={f.obrigatorio_em?.ao_perder === true}
                    onChange={(ev) => {
                      const next = [...fields];
                      next[i] = {
                        ...f,
                        obrigatorio_em: comGatilho(f.obrigatorio_em, "ao_perder", ev.target.checked),
                      };
                      setFields(next);
                    }}
                  />
                  {t("When lost")}
                </label>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "With nothing checked, this field is never required — that's the default behavior. Checked, it must be filled in for the deal to enter the chosen stage or be closed as won/lost.",
                )}
              </p>
            </div>
            {/* ── NO RESUMO DA PASSAGEM (issue #4303) ────────────────────────
                O interruptor que leva o valor deste campo ao cartão de
                passagem para humano. Mesma disciplina de `multiple`: desmarcar
                APAGA a chave, então o funil que ninguém tocou continua
                idêntico ao de antes (ausente = desligado, ver o schema). Só
                campo do NEGÓCIO: é o `crm_leads.custom_fields` que a passagem
                lê — prometer o mesmo para campo do contato seria mentir. */}
            {escopoDoCampo(f) === "negocio" && (
              <div className="space-y-1 lg:col-span-4">
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    aria-label={`${t("Show in the handoff summary")} — ${f.label || i + 1}`}
                    checked={f.mostrar_no_resumo_da_passagem === true}
                    onChange={(ev) => {
                      const next = [...fields];
                      const { mostrar_no_resumo_da_passagem: _apagada, ...semOpcao } = f;
                      next[i] = ev.target.checked
                        ? { ...f, mostrar_no_resumo_da_passagem: true }
                        : (semOpcao as CustomFieldDef);
                      setFields(next);
                    }}
                  />
                  {t("Show in the handoff summary")}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "When the conversation is handed to a person, the value of this field on the card appears in the handoff card summary. Off by default.",
                  )}
                </p>
              </div>
            )}
            {/* ── QUANDO ESTE CAMPO APARECE (issues #2728 e #4041) ──────────
                A condição que a ficha do contato, o dossiê e o painel do inbox
                leem para ESCONDER o campo: UMA condição (o de sempre) ou uma
                LISTA delas, em "qualquer uma" (OU) ou "todas" (E). Os
                operadores são exatamente os três que `campoVisivel` aplica — a
                tela não promete nenhum outro. Meio montada, a condição não
                grava (ver `normalizaMostrarQuando`), como `obrigatorio_em`; e
                numa lista a peneira é por linha, para a linha em branco do
                "+ condição" não derrubar as que já estavam prontas. */}
            <div className="space-y-1 lg:col-span-4">
              <p className="text-xs font-medium">{t("Show only when:")}</p>
              {linhas.map((condicao, ci) => (
                <div key={ci} className="flex flex-wrap items-center gap-2 text-xs">
                  <Select
                    value={condicao.campo || SEM_CONDICAO}
                    onValueChange={(campo) => {
                      const next = [...fields];
                      next[i] = {
                        ...f,
                        mostrar_quando:
                          campo === SEM_CONDICAO
                            ? removeCondicaoNoIndice(f.mostrar_quando, ci)
                            : escreveCondicaoNoIndice(f.mostrar_quando, ci, { campo }),
                      };
                      setFields(next);
                    }}
                  >
                    <SelectTrigger
                      aria-label={`${t("Condition field")} ${f.label || i + 1} ${ci + 1}`}
                    >
                      <SelectValue placeholder={t("Always show")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM_CONDICAO}>{t("Always show")}</SelectItem>
                      {fields
                        .filter((outra, j) => j !== i && outra.key.trim().length > 0)
                        .map((outra) => (
                          <SelectItem key={outra.key} value={outra.key}>
                            {outra.label || outra.key}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  {condicao.campo && (
                    <>
                      <Select
                        value={operadorDaCondicao(condicao)}
                        onValueChange={(op) => {
                          const next = [...fields];
                          next[i] = {
                            ...f,
                            mostrar_quando: escreveCondicaoNoIndice(f.mostrar_quando, ci, {
                              operador: op as OperadorDeMostra,
                            }),
                          };
                          setFields(next);
                        }}
                      >
                        <SelectTrigger
                          aria-label={`${t("Condition operator")} ${f.label || i + 1} ${ci + 1}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="igual">{t("is equal to")}</SelectItem>
                          <SelectItem value="contem">{t("contains")}</SelectItem>
                          <SelectItem value="maior_que">{t("is greater than")}</SelectItem>
                        </SelectContent>
                      </Select>
                      {/* O valor vem de lista quando o campo que MANDA na condição
                          é de lista fechada: digitar "Outro" errado deixaria a
                          condição montada e quieta, casando com nada. */}
                      {tipoTemOpcoes(
                        fields.find((o) => o.key === condicao.campo)?.type ?? "text",
                      ) ? (
                        <Select
                          value={valorDaCondicao(condicao) || SEM_VALOR_DA_CONDICAO}
                          onValueChange={(valor) => {
                            const next = [...fields];
                            next[i] = {
                              ...f,
                              mostrar_quando: escreveCondicaoNoIndice(f.mostrar_quando, ci, {
                                valor,
                              }),
                            };
                            setFields(next);
                          }}
                        >
                          <SelectTrigger
                            aria-label={`${t("Condition value")} ${f.label || i + 1} ${ci + 1}`}
                          >
                            <SelectValue placeholder={t("Condition value")} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SEM_VALOR_DA_CONDICAO}>
                              {t("Condition value")}
                            </SelectItem>
                            {fields
                              .find((o) => o.key === condicao.campo)
                              ?.options?.map((o) => (
                                <SelectItem key={o.value} value={o.value}>
                                  {o.label}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          className="w-40"
                          aria-label={`${t("Condition value")} ${f.label || i + 1} ${ci + 1}`}
                          value={valorDaCondicao(condicao)}
                          onChange={(ev) => {
                            const next = [...fields];
                            next[i] = {
                              ...f,
                              mostrar_quando: escreveCondicaoNoIndice(f.mostrar_quando, ci, {
                                valor: ev.target.value,
                              }),
                            };
                            setFields(next);
                          }}
                        />
                      )}
                    </>
                  )}
                  {linhas.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2"
                      aria-label={`${t("Remove condition")} ${f.label || i + 1} ${ci + 1}`}
                      onClick={() => {
                        const next = [...fields];
                        next[i] = {
                          ...f,
                          mostrar_quando: removeCondicaoNoIndice(f.mostrar_quando, ci),
                        };
                        setFields(next);
                      }}
                    >
                      <Trash size={14} aria-hidden />
                    </Button>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {condicoesDoCampo.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => {
                      const next = [...fields];
                      next[i] = { ...f, mostrar_quando: adicionaCondicao(f.mostrar_quando) };
                      setFields(next);
                    }}
                  >
                    <Plus size={14} aria-hidden className="mr-1" /> {t("+ condition")}
                  </Button>
                )}
                {/* O modo só aparece com duas condições ou mais: com uma, "qualquer
                    uma" e "todas" querem dizer a mesma coisa, e oferecer a escolha
                    sugere uma diferença que não existe. */}
                {condicoesDoCampo.length > 1 && (
                  <Select
                    value={modoDeclarado(f.mostrar_quando)}
                    onValueChange={(modo) => {
                      const next = [...fields];
                      next[i] = {
                        ...f,
                        mostrar_quando: escreveModoMostrarQuando(
                          f.mostrar_quando,
                          modo as ModoDeCondicao,
                        ),
                      };
                      setFields(next);
                    }}
                  >
                    <SelectTrigger
                      aria-label={`${t("Condition mode")} ${f.label || i + 1}`}
                      className="h-8 w-44 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="qualquer">{t("any of the conditions")}</SelectItem>
                      <SelectItem value="todas">{t("all of the conditions")}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Hidden, the field does not appear in the form and is not validated as required; the value already saved stays in the record.",
                )}
              </p>
            </div>
            {/* ── A QUE PERTENCE O CAMPO (issue #2791) ──────────────────────
                `negocio` (padrão) é o campo como ele sempre foi: aparece no
                card e no dossiê do negócio, gravado em `crm_leads.custom_fields`.
                `contato` tira o campo do card e o leva para a ficha do contato,
                cujo valor mora em `contacts.custom_fields`. A chave só é
                gravada quando vale `contato` — um funil sem ela continua
                idêntico ao de antes. */}
            {/* Fora do funil padrão o seletor só aparece para DESFAZER uma marca
                "Contato" que já exista (gravada quando este era o padrão). */}
            {(ehFunilPadrao || escopoDoCampo(f) === "contato") && (
              <div className="flex flex-wrap items-center gap-3 lg:col-span-4">
                <span className="text-xs font-medium">{t("This field belongs to:")}</span>
                <Select
                  value={escopoDoCampo(f)}
                  onValueChange={(escopo) => {
                    const next = [...fields];
                    const copia = { ...next[i] } as CustomFieldDef;
                    if (escopo === "contato") copia.escopo = "contato";
                    else delete (copia as { escopo?: unknown }).escopo;
                    next[i] = copia;
                    setFields(next);
                  }}
                >
                  <SelectTrigger
                    aria-label={`${t("Field scope")} ${i + 1}`}
                    className="h-8 w-40 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="negocio">{t("Deal")}</SelectItem>
                    <SelectItem value="contato">{t("Contact")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          )}
          </Draggable>
          );
        })}
        {lista.placeholder}
        </div>
            )}
          </Droppable>
        </DragDropContext>
        {/* A cota é do NEGÓCIO (issue #3111): o campo do contato não esconde o botão. */}
        {fields.filter((f) => escopoDoCampo(f) === "negocio").length < MAX_CAMPOS_DO_NEGOCIO && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setFields([
                ...fields,
                { key: `campo_${fields.length + 1}`, label: t("New field"), type: "text" },
              ])
            }
          >
            <Plus size={14} aria-hidden className="mr-1" /> {t("Add field")}
          </Button>
        )}
      </div>

      <div className="flex sm:justify-end">
        <Button onClick={handleSave} disabled={isPending} className="w-full sm:w-auto">
          {isPending ? t("Saving…") : t("Save vocabulary and fields")}
        </Button>
      </div>
    </div>
  );
}

