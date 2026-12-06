
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { RANGE_PAST_END, pageRange, pageFromUrl } from "@/lib/catalogo/busca-da-tela";
import { logger } from "@/lib/logger";

import { OMBUDSMAN_CHANNELS, OMBUDSMAN_STATUSES, type OmbudsmanChannel, type OmbudsmanStatus } from "./registro";
import { isOmbudsmanStatus } from "./transicao";

/** Manifestações por página. Constante do servidor, nunca da URL (ver cabeçalho). */
export const REPORTS_PER_PAGE = 25;


export interface ListedReport {
  id: string;
  protocolo: string;
  canal: OmbudsmanChannel;
  status: OmbudsmanStatus;
  createdAt: string;
}

export interface ListPage {
  manifestacoes: ListedReport[];

  pagina: number;
  porPagina: number;

  total: number;
  temMais: boolean;
}

export type ReportListResult =
  | { ok: true; pagina: ListPage }
  | { ok: false; erro: "erro_ao_ler" };

export interface ListDeps {
  supabase: SupabaseClient;
  /** A organização ATIVA da sessão — nunca de argumento do pedido. */
  organizationId: string;
}


export interface ListRequest {
  status?: string | null;
  pagina?: string | null;
}

const COLUMNS = "id, protocolo, canal, status, created_at";


const rowOfList = z.object({
  id: z.string(),
  protocolo: z.string(),
  canal: z.enum(OMBUDSMAN_CHANNELS),
  status: z.enum(OMBUDSMAN_STATUSES),
  created_at: z.string(),
});

/**
 * O status pedido, ou `null` para "todos". Valor desconhecido NÃO é erro: cai em
 * "todos" (ver cabeçalho). `null` aqui nunca significa "nenhum status".
 */
export function requestedStatus(raw: unknown): OmbudsmanStatus | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  return isOmbudsmanStatus(clean) ? clean : null;
}

/** Uma página da lista da organização. Nunca lança. */
export async function listReports(
  deps: ListDeps,
  request: ListRequest = {},
): Promise<ReportListResult> {
  const page = pageFromUrl(request.pagina ?? null);
  const status = requestedStatus(request.status);
  const [from, until] = pageRange(page, REPORTS_PER_PAGE);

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
    if (error.code === RANGE_PAST_END) {
      return {
        ok: true,
        pagina: {
          manifestacoes: [],
          pagina: page,
          porPagina: REPORTS_PER_PAGE,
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
  const reports = rows.flatMap<ListedReport>((rawLocal) => {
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
      porPagina: REPORTS_PER_PAGE,
      total,
      temMais: page * REPORTS_PER_PAGE < total,
    },
  };
}
