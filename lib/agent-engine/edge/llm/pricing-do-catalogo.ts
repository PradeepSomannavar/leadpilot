/** O PREÇO DO MODELO QUE A TABELA ESTÁTICA NÃO CONHECE VEM DO CATÁLOGO DA INSTALAÇÃO. */

import type pg from "pg";

import type { Logger } from "../../obs/logger";
import type { TokenUsage } from "./pricing";

/** O mínimo que este módulo precisa do pool — o seam passa o `pg.Pool` inteiro. */
export type DbDePreco = Pick<pg.Pool, "query">;

/** Uma linha de preço achada no banco, já em CENTAVOS por milhão de tokens. */
export interface PrecoDaInstalacao {
  entradaCentsPorMilhao: number;
  saidaCentsPorMilhao: number;
  /** De qual das duas tabelas a linha veio. Vai para o log da chamada: */
  origem: "catalogo" | "tabela_de_preco";
}

/** TTL do memo — o mesmo dos irmãos (`lib/ai/cost.ts`, `lib/ai/runtime/cost.ts`). */
const TTL_MS = 5 * 60_000;

interface Guardado {
  lidoEm: number;
  preco: PrecoDaInstalacao | null;
}

/**
 * Memo por (provedor, modelo): sem ele, o id desconhecido pagaria uma ida ao
 * banco em TODO turno — e o ausente é memoizado também, que é o caso do modelo …
 */
const memo = new Map<string, Guardado>();

/**
 * Uma linha por (provedor, modelo) já avisada. `null` de custo passa a ser
 * VISÍVEL;
 */
const avisados = new Set<string>();

/** Só para teste — zera o memo e a dedup dos avisos. */
export function _esquecerPrecosDoCatalogoParaTestes(): void {
  memo.clear();
  avisados.clear();
}

/**
 * As formas do id que o banco pode ter: o id completo, sem o sufixo de data do
 * vendor (`-20250805`, `-2024-08-06`) e o recorte sem o prefixo `provider/` …
 */
export function candidatosDeId(model: string): string[] {
  const semPrefixo = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const semData = (id: string) => id.replace(/-\d{8}$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "");
  const comHifen = (id: string) => id.replace(/\./g, "-");
  return [
    ...new Set([
      model,
      semData(model),
      semPrefixo,
      semData(semPrefixo),
      comHifen(semPrefixo),
      semData(comHifen(semPrefixo)),
      comHifen(model),
    ]),
  ].filter((id) => id !== "");
}

/**
 * O preço, em uma ida ao banco: `ai_models` (o catálogo que a tela mostra, o que
 * o cron diário reescreve) e `ai_pricing` (a tabela do orçamento, derivada do …
 */
const SQL = `
with candidatos_de_preco as (
  select id, ordem
    from unnest($1::text[]) with ordinality as c(id, ordem)
)
select c.id                                     as id,
       c.ordem::int                             as ordem,
       m.provider                               as provider,
       m.input_price_per_million_cents          as entrada,
       m.output_price_per_million_cents         as saida,
       'catalogo'                               as origem
  from candidatos_de_preco c
  join public.ai_models m
    on m.model_id = c.id
   and m.deprecated_at is null
union all
select c.id,
       c.ordem::int,
       null,
       p.prompt_cents_per_million_tokens,
       p.completion_cents_per_million_tokens,
       'tabela_de_preco'
  from candidatos_de_preco c
  join public.ai_pricing p
    on p.model = c.id
   and p.superseded_at is null
`;

interface LinhaDePrecoDoBanco {
  id: string;
  ordem: number;
  provider: string | null;
  entrada: string | number | null;
  saida: string | number | null;
  origem: string;
}

function numero(valor: string | number | null): number {
  if (valor === null || valor === undefined) return 0;
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Qual linha do banco vale para este id. PURA e exportada: é aqui que mora a
 * decisão (ordem dos candidatos, catálogo × tabela, empate de provedor), e é o …
 */
export function escolherPrecoDaLinha(
  linhas: readonly LinhaDePrecoDoBanco[],
  candidatos: readonly string[],
  provider: string,
): PrecoDaInstalacao | null {
  for (const id of candidatos) {
    const doId = linhas.filter((l) => l.id === id);
    if (doId.length === 0) continue;

    // O catálogo é a linha VIVA (o cron diário a reescreve com o preço publicado
    // hoje); `ai_pricing` é a cópia derivada dele. Havendo as duas, a viva manda.
    const doCatalogo = doId.filter((l) => l.origem === "catalogo");
    const candidatas = doCatalogo.length > 0 ? doCatalogo : doId;

    const comPreco = candidatas.filter((l) => l.entrada !== null || l.saida !== null);
    if (comPreco.length === 0) return null;

    // O MESMO id pode estar em mais de um provedor do catálogo (OpenRouter e
    // Requesty servem `openai/gpt-oss-120b` com preços próprios) — limite de …
    const escolhida =
      comPreco.find((l) => l.provider === provider) ??
      [...comPreco].sort((a, b) => (a.provider ?? "").localeCompare(b.provider ?? ""))[0]!;

    return {
      entradaCentsPorMilhao: numero(escolhida.entrada),
      saidaCentsPorMilhao: numero(escolhida.saida),
      origem: escolhida.origem === "catalogo" ? "catalogo" : "tabela_de_preco",
    };
  }
  return null;
}

/** A leitura do banco falhou — distinto de "o banco não tem preço". */
const FALHOU = Symbol("leitura_do_preco_falhou");

async function lerPreco(
  db: DbDePreco,
  model: string,
  provider: string,
  agora: number,
  log?: Logger,
): Promise<PrecoDaInstalacao | null | typeof FALHOU> {
  const chave = `${provider}|${model}`;
  const guardado = memo.get(chave);
  if (guardado !== undefined && agora - guardado.lidoEm < TTL_MS) return guardado.preco;

  try {
    const candidatos = candidatosDeId(model);
    // Só `$1`: o provedor desempata em JS (`escolherPrecoDaLinha`).
    const { rows } = await db.query<LinhaDePrecoDoBanco>(SQL, [candidatos]);
    const preco = escolherPrecoDaLinha(rows ?? [], candidatos, provider);
    memo.set(chave, { lidoEm: agora, preco });
    return preco;
  } catch (erro) {
    // Catálogo fora do ar NÃO pode derrubar uma chamada já paga: o custo volta a
    // ser desconhecido, que é exatamente o estado de antes desta frente.
    log?.warn("llm: leitura do preço do catálogo falhou — a chamada grava custo nulo", {
      provider,
      model,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return FALHOU;
  }
}

/**
 * O preço da instalação para um id que a tabela estática do motor não conhece.
 * Memoizado por (provedor, modelo); leitura que falha devolve `null`.
 */
export async function precoDaInstalacao(
  db: DbDePreco,
  model: string,
  provider: string,
  agora = Date.now(),
): Promise<PrecoDaInstalacao | null> {
  const preco = await lerPreco(db, model, provider, agora);
  return preco === FALHOU ? null : preco;
}

/** O custo em centavos (fracionário) pela tarifa que a instalação cadastrou. */
export function custoComPrecoDaInstalacao(preco: PrecoDaInstalacao, usage: TokenUsage): number {
  return (
    (usage.inputTokens * preco.entradaCentsPorMilhao +
      usage.outputTokens * preco.saidaCentsPorMilhao) /
    1_000_000
  );
}

/**
 * O QUE O SEAM CHAMA quando `costCents` devolveu `null`: custo em centavos pela
 * linha que a instalação tem, ou `null` com aviso no log quando não há preço em …
 */
export async function custoDoModeloForaDoMotor(
  db: DbDePreco,
  input: { model: string; provider: string; usage: TokenUsage; log?: Logger; agora?: number },
): Promise<number | null> {
  const preco = await lerPreco(
    db,
    input.model,
    input.provider,
    input.agora ?? Date.now(),
    input.log,
  );
  if (preco === FALHOU) return null;
  if (preco === null) {
    const chave = `${input.provider}|${input.model}`;
    if (!avisados.has(chave)) {
      avisados.add(chave);
      input.log?.warn(
        "llm: modelo sem preço no motor nem no catálogo — a chamada grava custo nulo",
        {
          provider: input.provider,
          model: input.model,
        },
      );
    }
    return null;
  }
  return custoComPrecoDaInstalacao(preco, input.usage);
}
