

import type pg from 'pg';

import type { RecursoDoPlano } from '@/lib/cobranca/vocabulario';

import type { OrigemDaChaveLlm } from './credentials';


export const PISO_DE_TETO_CENTS = 100;


export const PURPOSES_ISENTOS = [
  'connection_test',
  'jailbreak_detect',
  'promise_semantic',
] as const;


export type ModoDeOrcamento = 'off' | 'avisar' | 'bloquear';


export const AVISO_TITULO = 'AI spending went over the alert threshold you set';
export const AVISO_CORPO =
  "The AI keeps replying normally — this is the warning, not the stop. See how much has been spent and adjust the limit in AI Usage › Budget.";
export const BLOQUEIO_TITULO = 'The AI spending limit was reached';


export const HANDOFF_REASON_ORCAMENTO = 'orcamento_de_ia';


function inDollars(cents: number): string {
  return `US$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}


export function corpoDoBloqueio(spentCents: number, capCents: number): string {
  const pct = capCents > 0 ? Math.round((spentCents / capCents) * 100) : 0;
  return (
    `This month's AI spending reached ${inDollars(spentCents)} out of a limit of ${inDollars(capCents)} (${pct}%), and you chose for the AI to stop when it got there. The conversations being handled went to the HUMAN SUPPORT QUEUE — nobody was left without a next step, but someone needs to reply. Raising the limit or turning off the stop in AI Usage › Budget prevents NEW stops; each conversation already stopped goes back to automation through the "Return to automatic" button in its header.`
  );
}


export const LIMIAR_PADRAO_PCT = 80;


export type ChaveDeOrcamento = 'on' | 'avisar' | 'off';


export type RazaoDeSeguir =
  /** `enforcement_mode = 'off'`: a organização nunca ligou a proteção. */
  | 'modo_desligado'
  /** `AI_BUDGET_ENFORCEMENT=off`: kill switch do operador da instalação. */
  | 'chave_de_emergencia'
  /** `purpose` em `PURPOSES_ISENTOS`. */
  | 'purpose_isento'
  /** Teto ≤ 0 — "sem limite", nunca "bloqueia tudo". */
  | 'sem_teto'
  /** Teto abaixo de `PISO_DE_TETO_CENTS`: baixo demais para ser honrado. */
  | 'teto_abaixo_do_piso'
  /** Gasto ainda abaixo do limiar de alarme. O caminho normal. */
  | 'abaixo_do_limiar';

export interface EntradaDeOrcamento {

  modo: ModoDeOrcamento;

  tetoCents: number;

  gastoCents: number;

  efetivoEm: Date | null;

  agora: Date;

  purpose: string;

  chave: ChaveDeOrcamento;

  limiarPct: number;

  avisadoNesteMes: boolean;
}

export type Veredito =
  | { acao: 'seguir'; porque: RazaoDeSeguir }
  | { acao: 'avisar_e_seguir'; porque: 'primeiro_cruzamento' | 'limiar' }
  | { acao: 'bloquear'; porque: 'teto_atingido' };

function isExemptPurpose(purpose: string): boolean {
  return (PURPOSES_ISENTOS as readonly string[]).includes(purpose);
}


export function decidirOrcamento(input: EntradaDeOrcamento): Veredito {


  if (input.modo === 'off') {
    return { acao: 'seguir', porque: 'modo_desligado' };
  }



  if (input.chave === 'off') {
    return { acao: 'seguir', porque: 'chave_de_emergencia' };
  }


  if (isExemptPurpose(input.purpose)) {
    return { acao: 'seguir', porque: 'purpose_isento' };
  }


  if (input.tetoCents <= 0) {
    return { acao: 'seguir', porque: 'sem_teto' };
  }
  if (input.tetoCents < PISO_DE_TETO_CENTS) {
    return { acao: 'seguir', porque: 'teto_abaixo_do_piso' };
  }

  const thresholdCents = (input.tetoCents * input.limiarPct) / 100;
  if (input.gastoCents < thresholdCents) {
    return { acao: 'seguir', porque: 'abaixo_do_limiar' };
  }
  if (input.gastoCents < input.tetoCents) {
    return { acao: 'avisar_e_seguir', porque: 'limiar' };
  }





  if (input.modo !== 'bloquear') {
    return { acao: 'avisar_e_seguir', porque: 'limiar' };
  }


  if (input.chave === 'avisar') {
    return { acao: 'avisar_e_seguir', porque: 'limiar' };
  }



  if (input.efetivoEm === null || input.agora.getTime() < input.efetivoEm.getTime()) {
    return { acao: 'avisar_e_seguir', porque: 'limiar' };
  }


  if (!input.avisadoNesteMes) {
    return { acao: 'avisar_e_seguir', porque: 'primeiro_cruzamento' };
  }

  return { acao: 'bloquear', porque: 'teto_atingido' };
}


const OFF_SPELLINGS = new Set([
  'off',
  'false',
  '0',
  'no',
  'nao',
  'não',
  'disabled',
]);


export function normalizarChaveDeOrcamento(v: string | undefined): ChaveDeOrcamento {
  const raw = (v ?? '').trim().toLowerCase();
  if (OFF_SPELLINGS.has(raw)) return 'off';
  if (raw === 'avisar' || raw === 'warn') return 'avisar';
  return 'on';
}


export function normalizarModoDeOrcamento(v: string | null | undefined): ModoDeOrcamento {
  if (v === 'avisar' || v === 'bloquear') return v;
  return 'off';
}


export const SQL_ORCAMENTO = `
with orc as (
  select b.monthly_limit_cents            as teto,
         b.enforcement_mode               as modo,
         b.enforcement_effective_at       as efetivo_em,
         b.alarm_threshold_pct            as limiar_pct
    from ai_budgets b
   where b.organization_id = $1
),
gasto as (
  select public.fn_gasto_de_ia_do_mes($1) as spent
),
-- Lido ANTES dos inserts: todas as CTEs enxergam o MESMO snapshot, então
-- \`avisado_antes\` reflete o estado anterior a qualquer insert deste statement.
-- É \`created_at >= date_trunc('month', now())\` e NÃO \`status = 'open'\`: fechar o
-- aviso à mão não pode virar um bypass permanente do bloqueio.
avisado_antes as (
  select exists (
    select 1 from agent_inbox_items
     where organization_id = $1 and kind = 'budget_warning'
       and created_at >= date_trunc('month', now())
  ) as ja
),
-- LAÇO DE RETORNO: o gasto caiu abaixo do limiar — virou o mês, ou o admin
-- subiu o teto. Retrata os dois avisos. Sem isto o alerta CRÍTICO fica aceso
-- para sempre: o único auto-resolvedor do produto é o de circuit.ts, escopado
-- por ref_kind próprio, e o item de orçamento nunca teve ref_kind.
-- As TRÊS condições que retratam. A primeira é a do laço normal (o gasto caiu
-- abaixo do limiar); as outras duas fecham o item quando o gate PERDEU a
-- capacidade de reabri-lo — teto apagado ou derrubado abaixo do piso —, porque
-- \`decidirOrcamento\` devolve 'seguir' nesses dois casos e o alerta ficaria
-- aceso para sempre afirmando uma parada que não existe mais.
retrata as (
  update agent_inbox_items set status = 'resolved'
   where organization_id = $1
     and kind in ('budget_exceeded','budget_warning')
     and status = 'open'
     -- Só os itens do orçamento da ORG, e o legado sem referência. O item do
     -- teto do PLANO (ref_kind 'plano') tem retratação própria, em SQL_TETO_DO_PLANO.
     and (ref_kind is null or ref_kind = 'ai_budget')
     and (
       (select teto from orc) is null
       or (select teto from orc) < ${PISO_DE_TETO_CENTS}
       or (select spent from gasto) < (select teto * limiar_pct / 100.0 from orc)
     )
  returning 1
),
-- ⚠️ O \`teto >= piso\` NÃO é zelo: sem ele, teto 0 torna a condição do limiar
-- \`spent >= 0\` — SEMPRE verdadeira, já na primeira chamada, com gasto zero —, e
-- a CTE \`retrata\` acima exigia \`spent < 0\` para fechar. O par produzia um aviso
-- PERMANENTE e FALSO na Central, no caminho de primeira impressão (organização
-- nova, sem linha em \`ai_budgets\`, admin escolhendo "Me avisar" sem digitar
-- teto). Espelha as recusas 'sem_teto' e 'teto_abaixo_do_piso' de
-- \`decidirOrcamento\`: o efeito colateral não pode aplicar uma régua que a
-- decisão pura não aplica. A porta de escrita (PATCH /api/v1/ai/budget) recusa
-- o mesmo estado com 422 — isto aqui é a segunda camada, para a linha que
-- chegou por outro caminho.
avisa as (
  insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
  select $1, 'budget_warning', 'warn', $2, $3, 'ai_budget', $1
   where (select modo from orc) in ('avisar','bloquear')
     and (select teto from orc) >= ${PISO_DE_TETO_CENTS}
     and (select spent from gasto) >= (select teto * limiar_pct / 100.0 from orc)
     and not exists (
       select 1 from agent_inbox_items
        where organization_id = $1 and kind = 'budget_warning' and status = 'open'
     )
  -- on conflict SEM ALVO de propósito: com o alvo (organization_id, kind) e o
  -- predicado do índice, este statement passaria a EXIGIR que o índice único
  -- parcial da 0540 exista — num clone que aplicou o código antes do banco, a
  -- consulta do orçamento falharia com 42P10 e o chamador seguiria SEM TETO.
  -- Sem alvo a cláusula não depende de inferência nenhuma, e o veredito viaja
  -- inteiro; para estas linhas (kind de orçamento) o único conflito possível é
  -- o do índice da 0540. Quem chega segundo simplesmente não insere.
  on conflict do nothing
  returning 1
)
select (select teto from orc)         as teto,
       (select modo from orc)         as modo,
       (select efetivo_em from orc)   as efetivo_em,
       (select limiar_pct from orc)   as limiar_pct,
       (select spent from gasto)      as gasto,
       (select ja from avisado_antes) as avisado_antes;
`;



export const TITULO_TETO_DO_PLANO = 'The plan\'s AI usage has run out';
export const CORPO_TETO_DO_PLANO =
  'The AI usage included in the plan has run out this month. Conversations went to the team. Change plans in Settings › Plan and billing, add your own AI key or wait for next month.';

export const MOTIVO_TETO_DO_PLANO =
  'AI usage included in the company\'s plan used up this month — call refused before a single byte went to the provider; change plans in Settings › Plan and billing, add your own AI key or wait for the month to turn (agent_inbox_items kind=budget_exceeded ref_kind=plano)';

export type VereditoDoPlano =
  | {
      acao: 'seguir';
      porque: 'chave_de_emergencia' | 'chave_da_organizacao' | 'purpose_isento' | 'sem_teto' | 'abaixo_do_teto';
    }
  | { acao: 'bloquear'; porque: 'teto_do_plano' };


export function decidirTetoDoPlano(e: {
  tetoUsdCents: number | null;
  gastoUsdCents: number;
  origemDaChave: OrigemDaChaveLlm;
  purpose: string;
  chave: ChaveDeOrcamento;
}): VereditoDoPlano {
  if (e.chave === 'off') return { acao: 'seguir', porque: 'chave_de_emergencia' };
  if (e.origemDaChave !== 'chave_da_instalacao') return { acao: 'seguir', porque: 'chave_da_organizacao' };
  if (isExemptPurpose(e.purpose)) return { acao: 'seguir', porque: 'purpose_isento' };
  if (e.tetoUsdCents === null) return { acao: 'seguir', porque: 'sem_teto' };
  if (e.gastoUsdCents < e.tetoUsdCents) return { acao: 'seguir', porque: 'abaixo_do_teto' };
  return { acao: 'bloquear', porque: 'teto_do_plano' };
}

const AI_CAP_RESOURCE: RecursoDoPlano = 'ia_usd_cents';


export const SQL_TETO_DO_PLANO = `
with plano as (
  select public.fn_limite_do_plano($1, $2) as teto
),
leitura as (
  select teto,
         case when teto is null then null else public.fn_gasto_de_ia_do_mes($1) end as gasto
    from plano
),
retrata as (
  update agent_inbox_items set status = 'resolved'
   where organization_id = $1
     and kind = 'budget_exceeded'
     and ref_kind = 'plano'
     and status = 'open'
     and ((select teto from leitura) is null or (select gasto from leitura) < (select teto from leitura))
  returning 1
)
select teto, gasto from leitura;
`;

export type LeituraDoTetoDoPlano =
  | { tetoUsdCents: number | null; gastoUsdCents: number }
  | { indisponivel: string };


export async function lerTetoDoPlano(
  db: Pick<pg.Pool, 'query'>,
  organizationId: string,
): Promise<LeituraDoTetoDoPlano> {
  try {
    const { rows } = await db.query<{ teto: number | string | null; gasto: number | string | null }>(
      SQL_TETO_DO_PLANO,
      [organizationId, AI_CAP_RESOURCE],
    );
    const row = rows[0];
    return {
      tetoUsdCents: row?.teto === null || row?.teto === undefined ? null : Number(row.teto),
      gastoUsdCents: Number(row?.gasto ?? 0),
    };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    const text = err instanceof Error ? err.message : String(err);
    return { indisponivel: `${typeof code === 'string' ? code : 'sem_sqlstate'}: ${text}`.slice(0, 300) };
  }
}
