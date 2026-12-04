
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { FAIXA_ALEM_DO_FIM, intervaloDaPagina, paginaDaUrl } from "@/lib/catalogo/busca-da-tela";
import { logger } from "@/lib/logger";

import { CANAIS_DA_OUVIDORIA, STATUS_DA_OUVIDORIA, type CanalDaOuvidoria, type StatusDaOuvidoria } from "./registro";
import { ehStatusDaOuvidoria } from "./transicao";

/** Manifestações por página. Constante do servidor, nunca da URL (ver cabeçalho). */
export const MANIFESTACOES_POR_PAGINA = 25;


export interface ManifestacaoNaLista {
  id: string;
  protocolo: string;
  canal: CanalDaOuvidoria;
  status: StatusDaOuvidoria;
  createdAt: string;
}

export interface PaginaDaLista {
  manifestacoes: ManifestacaoNaLista[];

  pagina: number;
  porPagina: number;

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


export interface PedidoDaLista {
  status?: string | null;
  pagina?: string | null;
}

const COLUMNS = "id, protocolo, canal, status, created_at";


const rowOfList = z.object({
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
export function statusPedido(raw: unknown): StatusDaOuvidoria | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  return ehStatusDaOuvidoria(clean) ? clean : null;
}

/** Uma página da lista da organização. Nunca lança. */
export async function listarManifestacoes(
  deps: DepsDaLista,
  request: PedidoDaLista = {},
): Promise<ResultadoDaLista> {
  const page = paginaDaUrl(request.pagina ?? null);
  const status = statusPedido(request.status);
  const [from, until] = intervaloDaPagina(page, MANIFESTACOES_POR_PAGINA);

  let query = deps.supabase
    .from("ouvidoria_manifestacoes")
    .select(COLUMNS, { count: "exact" })
    // A cerca de tenant: sem esta linha a lista mostra o acervo do vizinho, e
    // não há sintoma na tela (ver cabeçalho e o caso de tenant do teste).
    .eq("organization_id", deps.organizationId);

  if (status) query = query.eq("status", status);

  const { data, error, count } = await query




    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, until);

  if (error) {
    // Página além da última: lista vazia, não erro (ver cabeçalho).
    if (error.code === FAIXA_ALEM_DO_FIM) {
      return {
        ok: true,
        pagina: {
          manifestacoes: [],
          pagina: page,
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

  const rows = Array.isArray(data) ? data : [];
  const reports = rows.flatMap<ManifestacaoNaLista>((rawLocal) => {
    const read = rowOfList.safeParse(rawLocal);
    if (!read.success) {


      logger.warn("[ouvidoria] linha fora do formato na lista", { organization_id: deps.organizationId });
      return [];
    }
    const l = read.data;
    return [{ id: l.id, protocolo: l.protocolo, canal: l.canal, status: l.status, createdAt: l.created_at }];
  });

  const total = typeof count === "number" ? count : reports.length;

  return {
    ok: true,
    pagina: {
      manifestacoes: reports,
      pagina: page,
      porPagina: MANIFESTACOES_POR_PAGINA,
      total,
      temMais: page * MANIFESTACOES_POR_PAGINA < total,
    },
  };
}
