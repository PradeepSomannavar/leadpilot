/**
 * Os MÓDULOS OPCIONAIS da instalação: desligados por padrão, ligados pelo dono
 * do servidor em `/admin/sistema`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import { logger } from "@/lib/logger";

/**
 * `banco_externo`, `fluxos_atendimento`, `propostas`, `crm_b2b`, `cobranca`, `login_codex`, `setores`, `avisos`, `conferir_whatsapp`, `mcp_por_agente`, `cold_call`, `status_whatsapp`, `painel_atendimento`, `reservas_de_lugar`, `link_de_pagamento`, `canal_bot`, `campanha_por_email`, `revisao_por_km`, `agencias` e `catalogo_por_feed` ligam/desligam por uma linha em `platform_config`
 * (ver o resto deste arquivo). `honorarios`, `financeiro`, `lista_de_espera` e `ouvidoria` são MÓDULOS DE TABELA (ADR-0002):
 */
export const MODULOS_OPCIONAIS = [
  "banco_externo",
  "fluxos_atendimento",
  "propostas",
  "crm_b2b",
  "honorarios",
  "cadencias",
  // #1907 item 4 — a comanda nasce em `modulos_instalados` como os honorários:
  "financeiro",
  // Doc 208 (A): a lista de espera da agenda. A tabela nasce só onde o módulo é
  // instalado, e cada organização ainda escolhe os prazos antes de ligar.
  "lista_de_espera",
  // #3611 (fatia 1, PR #3625): a tabela `ouvidoria_manifestacoes` nasce só em
  // `fn_ouvidoria_provisionar`.
  "ouvidoria",
  "cobranca",
  "login_codex",
  "setores",
  "avisos",
  "conferir_whatsapp",
  "mcp_por_agente",
  "cold_call",
  "status_whatsapp",
  "painel_atendimento",
  "reservas_de_lugar",
  "link_de_pagamento",
  "canal_bot",
  "campanha_por_email",
  "revisao_por_km",
  "agencias",
  "catalogo_por_feed",
] as const;
export type ModuloOpcional = (typeof MODULOS_OPCIONAIS)[number];

/** Os módulos de tabela do ADR-0002 dentro de `MODULOS_OPCIONAIS` — resolvidos por
 * `modulos_instalados.estado = 'ativo'`, nunca por `platform_config`. */
const MODULOS_DE_TABELA = ["honorarios", "financeiro", "lista_de_espera", "cadencias", "ouvidoria"] as const satisfies readonly ModuloOpcional[];

/**
 * Só os módulos por FLAG — os que a tela `/admin/sistema` liga e desliga via
 * `updateModuloDaInstalacao`. Um módulo de tabela NUNCA entra aqui:
 */
export const MODULOS_OPCIONAIS_POR_FLAG = [
  "banco_externo",
  "fluxos_atendimento",
  "propostas",
  "crm_b2b",
  "cobranca",
  "login_codex",
  "setores",
  "avisos",
  "conferir_whatsapp",
  "mcp_por_agente",
  "cold_call",
  "status_whatsapp",
  "painel_atendimento",
  "reservas_de_lugar",
  "link_de_pagamento",
  "canal_bot",
  "campanha_por_email",
  "revisao_por_km",
  "agencias",
  "catalogo_por_feed",
] as const satisfies readonly ModuloOpcional[];

/** A linha de cada módulo por FLAG em `platform_config`. O formato é o da CHECK da 0341.
 * Não inclui os módulos de tabela — esses vêm de `modulos_instalados`. */
export const CHAVE_DO_MODULO: Record<(typeof MODULOS_OPCIONAIS_POR_FLAG)[number], string> = {
  banco_externo: "MODULO_BANCO_EXTERNO",
  // Doc 64 (a): os fluxos de atendimento do #1130 entram desligados.
  fluxos_atendimento: "MODULO_FLUXOS_DE_ATENDIMENTO",
  // Doc 79 (b): a proposta comercial do #1832 tem DUAS chaves — esta, de quem
  // administra o servidor (quem revende decide se oferece), e a de cada …
  propostas: "MODULO_PROPOSTAS",
  // Doc 68 (b): empresas, pessoas que decidem e importação de planilha — a
  // metade B2B do #1621. A maior parte de quem usa vende para pessoas;
  crm_b2b: "MODULO_CRM_B2B",
  // Spec da cobrança do revendedor (§1.2, D-1): capacidade do NÚCLEO com chave
  // da instalação. As tabelas `cobranca_*` existem em todo banco, vazias;
  cobranca: "MODULO_COBRANCA",
  // #1639: o login do Codex por assinatura. Desligado por padrão é a condição
  // que o mantenedor pôs (02/10):
  login_codex: "MODULO_LOGIN_CODEX",
  // Doc 213 (A): os setores de atendimento do #3485 entram desligados. Eles
  // organizam e filtram a Equipe e não mudam quem recebe a conversa;
  setores: "MODULO_SETORES",
  // #1418 (fatia 1): o aviso que o admin da empresa escreve e que chega como
  // push para a equipe.
  avisos: "MODULO_AVISOS",
  // #3887: a prospecção pergunta ao WhatsApp, pela conexão por QR do cliente, se
  // cada telefone achado tem conta.
  conferir_whatsapp: "MODULO_CONFERIR_WHATSAPP",
  // Doc 252 (A): os servidores MCP POR AGENTE do #3857, com OAuth em que cada
  // cliente autoriza a própria conta.
  mcp_por_agente: "MODULO_MCP_POR_AGENTE",
  // #3933: a fila de ligações ativas (cold call). Discagem ativa é coisa de nicho
  // (régua do núcleo enxuto):
  cold_call: "MODULO_COLD_CALL",
  // #3397: publicar Status por token é peça de marketing de quem integra outro
  // sistema, não atendimento (régua do núcleo enxuto).
  status_whatsapp: "MODULO_STATUS_WHATSAPP",
  // #3403: a tela de leitura de quem atende um número só. Quem atende bem pelo
  // Inbox não precisa dela (régua do núcleo enxuto).
  painel_atendimento: "MODULO_PAINEL_DE_ATENDIMENTO",
  // Doc 283 (A): o lugar com capacidade em pessoas do #4029 (mesa, camarote,
  // quadra) serve a restaurante, casa de evento e quadra, não à maioria.
  reservas_de_lugar: "MODULO_RESERVAS_DE_LUGAR",
  // Doc 232 (A) e doc 280 (A): o recebimento do cliente final na conversa, com
  // o aviso de "pago" do provedor (#3509).
  link_de_pagamento: "MODULO_LINK_DE_PAGAMENTO",
  // Doc 216 (A): o canal do robô de mensagens do #3486 é integração OPCIONAL.
  canal_bot: "MODULO_CANAL_BOT",
  // Doc 305 (A): a campanha por e-mail do #4289 chegou em partes. Esta guarda o
  // assunto, o corpo e o público;
  campanha_por_email: "MODULO_CAMPANHA_POR_EMAIL",
  // #4376 (PR #4536 de @webtecnica): a quilometragem informada vira a data
  // prevista da próxima revisão.
  revisao_por_km: "MODULO_REVISAO_POR_KM",
  // Doc 321 (1A): a agência que administra as empresas dos clientes (#4034, de
  agencias: "MODULO_AGENCIAS",

  // Doc 322 (A): o catálogo sincronizado por feed do #3587 (PR #4179 de
  catalogo_por_feed: "MODULO_CATALOGO_POR_FEED",
};

const LIGADO = "ligado";
const DESLIGADO = "desligado";

/** Os módulos ligados nesta instalação, dos dois mecanismos. Nunca lança: erro de banco =
 * nenhum módulo daquele mecanismo — falha fechada, os dois lados. */
export async function modulosLigados(db: SupabaseClient): Promise<ModuloOpcional[]> {
  const [porFlag, porTabela] = await Promise.all([
    modulosLigadosPorFlag(db),
    modulosDeTabelaAtivos(db),
  ]);
  return [...porFlag, ...porTabela];
}

async function modulosLigadosPorFlag(
  db: SupabaseClient,
): Promise<Array<(typeof MODULOS_OPCIONAIS_POR_FLAG)[number]>> {
  try {
    const { data, error } = await db
      .from("platform_config")
      .select("chave, valor")
      .in("chave", Object.values(CHAVE_DO_MODULO));
    if (error) {
      logger.warn("módulos da instalação: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const linhas = (data ?? []) as Array<{ chave: string; valor: string | null }>;
    return MODULOS_OPCIONAIS_POR_FLAG.filter((m) =>
      linhas.some((l) => l.chave === CHAVE_DO_MODULO[m] && l.valor === LIGADO),
    );
  } catch (erro) {
    logger.warn("módulos da instalação: leitura falhou — tratando todos como desligados", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return [];
  }
}

async function modulosDeTabelaAtivos(
  db: SupabaseClient,
): Promise<Array<(typeof MODULOS_DE_TABELA)[number]>> {
  try {
    const { data, error } = await db
      .from("modulos_instalados")
      .select("modulo, estado")
      .in("modulo", MODULOS_DE_TABELA)
      .eq("estado", "ativo");
    if (error) {
      // A tabela nasce na migration 0340, que já é antiga; um 42P01 aqui só aconteceria num
      // banco anterior a ela, e falhar fechado (nenhum módulo de tabela ativo) é o correto.
      logger.warn("módulos de tabela: leitura recusada — tratando todos como desligados", {
        codigo: error.code,
        detalhe: error.message,
      });
      return [];
    }
    const linhas = (data ?? []) as Array<{ modulo: string }>;
    return MODULOS_DE_TABELA.filter((m) => linhas.some((l) => l.modulo === m));
  } catch (erro) {
    logger.warn("módulos de tabela: leitura falhou — tratando todos como desligados", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return [];
  }
}

export async function moduloLigado(db: SupabaseClient, modulo: ModuloOpcional): Promise<boolean> {
  return (await modulosLigados(db)).includes(modulo);
}

/** Quanto tempo o turno do agente confia na última leitura da chave. */
export const MEMO_DO_MODULO_MS = 30_000;

const memoDoModulo = new Map<ModuloOpcional, { ligado: boolean; ate: number }>();

/**
 * `moduloLigado` com memo de processo — para o caminho QUENTE (o turno do
 * agente). Telas e rotas seguem lendo o banco a cada vez.
 */
export async function moduloLigadoComMemo(
  db: SupabaseClient,
  modulo: ModuloOpcional,
  agora: number = Date.now(),
): Promise<boolean> {
  const memo = memoDoModulo.get(modulo);
  if (memo !== undefined && memo.ate > agora) return memo.ligado;
  const ligado = await moduloLigado(db, modulo);
  memoDoModulo.set(modulo, { ligado, ate: agora + MEMO_DO_MODULO_MS });
  return ligado;
}

/** A chave da COBRANÇA com o mesmo memo, para quem só tem o pool `pg`: */
export async function cobrancaLigadaComMemo(
  db: Pick<pg.Pool, "query">,
  agora: number = Date.now(),
): Promise<boolean> {
  const memo = memoDoModulo.get("cobranca");
  if (memo !== undefined && memo.ate > agora) return memo.ligado;
  let ligado = false;
  try {
    const { rows } = await db.query<{ ligada: boolean }>("select public.fn_cobranca_ligada() as ligada");
    ligado = rows[0]?.ligada === true;
  } catch (erro) {
    logger.warn("módulos da instalação: leitura da cobrança falhou — tratando como desligada", {
      codigo: (erro as { code?: unknown } | null)?.code,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
  }
  memoDoModulo.set("cobranca", { ligado, ate: agora + MEMO_DO_MODULO_MS });
  return ligado;
}

/** Só para teste: esquece o memo. */
export function esquecerMemoDosModulos(): void {
  memoDoModulo.clear();
}

/**
 * Módulos que existem no código mas ainda NÃO podem ser ligados por quem opera
 * (a capacidade chega em partes e o que a torna usável ainda não entrou). …
 */
export const MODULOS_AINDA_NAO_LIGAVEIS: readonly ModuloOpcional[] = ["campanha_por_email"];

/**
 * Módulos que são decisão SÓ de quem administra o servidor e não aparecem para a
 * empresa em Configurações › Recursos opcionais.
 */
export const MODULOS_SO_DA_INSTALACAO: readonly ModuloOpcional[] = ["cobranca", "agencias"];

/**
 * Grava a escolha de quem administra a instalação. `semeado_do_env = false`
 * pela regra da 0341: foi uma pessoa, e nada sobrescreve.
 */
export async function gravarModulo(
  db: SupabaseClient,
  modulo: (typeof MODULOS_OPCIONAIS_POR_FLAG)[number],
  ligado: boolean,
  ator: string,
): Promise<boolean> {
  const { error } = await db.from("platform_config").upsert(
    {
      chave: CHAVE_DO_MODULO[modulo],
      valor: ligado ? LIGADO : DESLIGADO,
      eh_segredo: false,
      semeado_do_env: false,
      updated_by: ator,
    },
    { onConflict: "chave" },
  );
  if (error) {
    logger.error("módulos da instalação: não deu para gravar", {
      modulo,
      codigo: error.code,
      detalhe: error.message,
    });
    return false;
  }
  return true;
}
