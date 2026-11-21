/** OUVIDORIA — A LISTA DA TELA DE GESTÃO (#3611, fatia 3). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { FAIXA_ALEM_DO_FIM, intervaloDaPagina, paginaDaUrl } from "@/lib/catalogo/busca-da-tela";
import { logger } from "@/lib/logger";

import { CANAIS_DA_OUVIDORIA, STATUS_DA_OUVIDORIA, type CanalDaOuvidoria, type StatusDaOuvidoria } from "./registro";
import { ehStatusDaOuvidoria } from "./transicao";

/** Manifestações por página. Constante do servidor, nunca da URL (ver cabeçalho). */
export const MANIFESTACOES_POR_PAGINA = 25;

/** Uma linha da lista. Sem `texto`: o relato é do detalhe. */
export interface ManifestacaoNaLista {
  id: string;
  protocolo: string;
  canal: CanalDaOuvidoria;
  status: StatusDaOuvidoria;
  createdAt: string;
}

export interface PaginaDaLista {
  manifestacoes: ManifestacaoNaLista[];
  /** A página que foi lida (1 quando a URL não pedia nenhuma). */
  pagina: number;
  porPagina: number;
  /** Total de manifestações que casam com o filtro — não o tamanho da página. */
  total: number;
  temMais: boolean;
}

export type ResultadoDaLista =
  | { ok: true; pagina: PaginaDaLista }
  | { ok: false; erro: "erro_ao_ler" };

export interface DepsDaLista {
  supabase: SupabaseClient;
  /** A organização ATIVA da sessão — nunca de argumento do pedido. */
  organizationId: string;
}

/** O pedido como ele chega da URL: texto solto, sem tipo. */
export interface PedidoDaLista {
  status?: string | null;
  pagina?: string | null;
}

const COLUNAS = "id, protocolo, canal, status, created_at";

/** A linha como o banco a devolve. Os enums são os mesmos CHECKs da tabela. */
const linhaDaLista = z.object({
  id: z.string(),
  protocolo: z.string(),
  canal: z.enum(CANAIS_DA_OUVIDORIA),
  status: z.enum(STATUS_DA_OUVIDORIA),
  created_at: z.string(),
});

/**
 * O status pedido, ou `null` para "todos". Valor desconhecido NÃO é erro: cai em
 * "todos" (ver cabeçalho). `null` aqui nunca significa "nenhum status".
 */
export function statusPedido(bruto: unknown): StatusDaOuvidoria | null {
  if (typeof bruto !== "string") return null;
  const limpo = bruto.trim();
  return ehStatusDaOuvidoria(limpo) ? limpo : null;
}

/** Uma página da lista da organização. Nunca lança. */
export async function listarManifestacoes(
  deps: DepsDaLista,
  pedido: PedidoDaLista = {},
): Promise<ResultadoDaLista> {
  const pagina = paginaDaUrl(pedido.pagina ?? null);
  const status = statusPedido(pedido.status);
  const [de, ate] = intervaloDaPagina(pagina, MANIFESTACOES_POR_PAGINA);

  let consulta = deps.supabase
    .from("ouvidoria_manifestacoes")
    .select(COLUNAS, { count: "exact" })
    // A cerca de tenant: sem esta linha a lista mostra o acervo do vizinho, e
    // não há sintoma na tela (ver cabeçalho e o caso de tenant do teste).
    .eq("organization_id", deps.organizationId);

  if (status) consulta = consulta.eq("status", status);

  const { data, error, count } = await consulta
    // Mais recentes primeiro — é a pergunta da tela. O desempate por `id` existe
    // para a página ser determinística quando duas manifestações entram no
    // mesmo instante (o `created_at` empata, e sem desempate a linha pode
    // aparecer em duas páginas ou em nenhuma).
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(de, ate);

  if (error) {
    // Página além da última: lista vazia, não erro (ver cabeçalho).
    if (error.code === FAIXA_ALEM_DO_FIM) {
      return {
        ok: true,
        pagina: {
          manifestacoes: [],
          pagina,
          porPagina: MANIFESTACOES_POR_PAGINA,
          total: 0,
          temMais: false,
        },
      };
    }
    logger.warn("[ouvidoria] a listagem da tela falhou", {
      organization_id: deps.organizationId,
      error: error.message,
    });
    return { ok: false, erro: "erro_ao_ler" };
  }

  const linhas = Array.isArray(data) ? data : [];
  const manifestacoes = linhas.flatMap<ManifestacaoNaLista>((bruta) => {
    const lida = linhaDaLista.safeParse(bruta);
    if (!lida.success) {
      // Os CHECKs da tabela tornam isto impossível; se acontecer, fica no log
      // em vez de a linha sumir da lista sem rastro.
      logger.warn("[ouvidoria] linha fora do formato na lista", { organization_id: deps.organizationId });
      return [];
    }
    const l = lida.data;
    return [{ id: l.id, protocolo: l.protocolo, canal: l.canal, status: l.status, createdAt: l.created_at }];
  });

  const total = typeof count === "number" ? count : manifestacoes.length;

  return {
    ok: true,
    pagina: {
      manifestacoes,
      pagina,
      porPagina: MANIFESTACOES_POR_PAGINA,
      total,
      temMais: pagina * MANIFESTACOES_POR_PAGINA < total,
    },
  };
}
