/** GET /api/v1/contacts/duplicates — quem é a MESMA pessoa cadastrada duas vezes. */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import {
  encontrarContatosDuplicados,
  encontrarParecidosPorNome,
  principalSugerido,
  type ContatoParaDeduplicar,
} from "@/lib/contacts/duplicados";
import { lerParesDispensados } from "@/lib/contacts/dispensar-par";
import { traduzir } from "@/lib/i18n/dicionario";
import { duplicadosPorNomeLigado } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Teto de linhas varridas. */
const TETO_DE_VARREDURA = 2000;

/** Tamanho de cada página da varredura. */
const TAMANHO_DA_PAGINA = 1000;

const COLUNAS_DO_CONTATO =
  "id, name, display_name, address_book_name, email, email_normalized, phone_number, wa_identity, wa_lid, is_merged_into, is_anonymized, source_metadata, created_at, last_activity_at";

/** Cada id custa ~37 caracteres na URL do PostgREST; 100 ficam abaixo do limite comum de 8 KB de um proxy. */
const LOTE_DE_IDS = 100;

/** O CPF de cada ficha, para comparar. A leitura é do servidor, filtrada pela organização da sessão. */
async function comHashDeCpf(
  admin: SupabaseClient,
  orgId: string,
  linhas: Omit<ContatoParaDeduplicar, "cpf_hash">[],
): Promise<ContatoParaDeduplicar[]> {
  const hashPorId = new Map<string, string>();
  for (let inicio = 0; inicio < linhas.length; inicio += LOTE_DE_IDS) {
    const { data, error } = await admin
      .from("contacts")
      .select("id, cpf_hash")
      .eq("organization_id", orgId)
      .in("id", linhas.slice(inicio, inicio + LOTE_DE_IDS).map((c) => c.id))
      .not("cpf_hash", "is", null);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { id: string; cpf_hash: string }[]) hashPorId.set(r.id, r.cpf_hash);
  }
  return linhas.map((c) => ({ ...c, cpf_hash: hashPorId.get(c.id) ?? null }));
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const user = await loadAuthUser();
  if (!user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const ativa = await orgAtivaDaApi(user, requestId);
  if (!ativa.ok) return ativa.response;
  const org = ativa.org;
  if (!org) {
    const t = (texto: string) => traduzir(texto, user.idioma);
    return fail("forbidden_tenant", t("Active organization not resolved."), 403, { requestId });
  }

  const supabase = await createClient();

  // Varredura PAGINADA por `range`, com ordem estável (`created_at`, `id`): o
  // fim é provado pelo `count` exato ou por página VAZIA.
  const linhas: Omit<ContatoParaDeduplicar, "cpf_hash">[] = [];
  let totalDeVivos: number | null = null;
  let acabou = false;
  for (let pagina = 0; linhas.length <= TETO_DE_VARREDURA && !acabou; pagina++) {
    const inicio = linhas.length;
    const pedaco = Math.min(TAMANHO_DA_PAGINA, TETO_DE_VARREDURA + 1 - linhas.length);
    const { data, error, count } = await supabase
      .from("contacts")
      .select(COLUNAS_DO_CONTATO, pagina === 0 ? { count: "exact" } : undefined)
      .eq("organization_id", org.orgId)
      .is("is_merged_into", null)
      .eq("is_anonymized", false)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(inicio, inicio + pedaco - 1);
    if (error) {
      return fail("internal_error", error.message, 500, { requestId });
    }
    if (pagina === 0) totalDeVivos = count;
    const lote = (data ?? []) as unknown as Omit<ContatoParaDeduplicar, "cpf_hash">[];
    linhas.push(...lote);
    acabou = lote.length === 0 || (totalDeVivos !== null && linhas.length >= totalDeVivos);
  }

  const varreuTudo =
    totalDeVivos !== null ? totalDeVivos <= TETO_DE_VARREDURA : linhas.length <= TETO_DE_VARREDURA;

  // As dispensas e o CPF são lidos com o cliente administrador, filtrado pela
  // organização da SESSÃO (nunca do pedido):
  let dispensados: Set<string>;
  let varridos: ContatoParaDeduplicar[];
  let sugestaoPorNome: boolean;
  try {
    const admin = createAdminClient();
    const { data: organizacao, error: erroOrg } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", org.orgId)
      .maybeSingle();
    if (erroOrg) throw new Error(erroOrg.message);
    sugestaoPorNome = duplicadosPorNomeLigado(organizacao?.settings);
    dispensados = sugestaoPorNome ? await lerParesDispensados(admin, org.orgId) : new Set<string>();
    varridos = await comHashDeCpf(admin, org.orgId, linhas.slice(0, TETO_DE_VARREDURA));
  } catch {
    // Sem o detalhe do erro na resposta: a mensagem do banco não é para quem opera a tela.
    return fail("internal_error", "Couldn't read the duplicates data.", 500, {
      requestId,
    });
  }

  // Os fortes vêm sempre, com o mesmo formato. O nome vem depois, em grupos de
  // dois — sugestão para conferir, não prova — e SÓ se a empresa ligou a opção.
  const grupos = [
    ...encontrarContatosDuplicados(varridos),
    ...(sugestaoPorNome ? encontrarParecidosPorNome(varridos, { dispensados }) : []),
  ];

  return ok(
    grupos.map((grupo) => ({
      chave: grupo.chave,
      motivos: grupo.motivos,
      principal_sugerido: principalSugerido(grupo),
      contatos: grupo.contatos.map((c) => ({
        id: c.id,
        name: c.name,
        display_name: c.display_name,
        address_book_name: c.address_book_name ?? null,
        email: c.email,
        phone_number: c.phone_number,
        created_at: c.created_at,
        last_activity_at: c.last_activity_at,
      })),
    })),
    { requestId, meta: { varreu_tudo: varreuTudo, contatos_varridos: Math.min(linhas.length, TETO_DE_VARREDURA), sugestao_por_nome: sugestaoPorNome } },
  );
}
