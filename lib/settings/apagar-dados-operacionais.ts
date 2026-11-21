import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Reset dos dados de ATENDIMENTO de uma organização — o motor da "Zona de
 * perigo" de Configurações › Organização.
 */

/** Uma raiz do apagamento: a tabela e por que ela vem nesta posição. */
interface Raiz {
  readonly tabela: TabelaOperacional;
  readonly porque: string;
}

export type TabelaOperacional =
  | "messages"
  | "conversations"
  | "calendar_appointments"
  | "orders"
  // D10: `crm_proposals` tem FK SET NULL (não mais CASCADE) para lead e
  // contato — sem raiz própria aqui, uma proposta enviada ficaria órfã PARA
  // SEMPRE num reset "total" da organização, e o PDF dela continuaria
  // ocupando o bucket sem nenhuma linha apontando pra ele.
  | "crm_proposals"
  | "crm_leads"
  | "contacts";

/**
 * A ordem é a do apagamento e é significativa: quem tem FK RESTRICT para
 * `contacts` precisa sair antes dele.
 */
export const RAIZES_DO_APAGAMENTO: readonly Raiz[] = [
  { tabela: "messages", porque: "FK RESTRICT to contacts" },
  { tabela: "conversations", porque: "FK RESTRICT to contacts" },
  { tabela: "calendar_appointments", porque: "FK RESTRICT to contacts" },
  { tabela: "orders", porque: "FK SET NULL to contacts; nobody references it" },
  { tabela: "crm_proposals", porque: "FK SET NULL to contacts and crm_leads (D10) — its own root" },
  { tabela: "crm_leads", porque: "FK SET NULL to contacts" },
  { tabela: "contacts", porque: "the root of the graph — always last" },
] as const;

export type ContagensApagadas = Record<TabelaOperacional, number>;

export interface FalhaAoApagar {
  readonly tabela: TabelaOperacional;
  readonly mensagem: string;
}

export type ResultadoDoApagamento =
  | { readonly ok: true; readonly counts: ContagensApagadas; readonly pdfsRemovidos: number }
  | { readonly ok: false; readonly falha: FalhaAoApagar; readonly counts: ContagensApagadas; readonly pdfsRemovidos: number };

function contagensZeradas(): ContagensApagadas {
  return {
    messages: 0,
    conversations: 0,
    calendar_appointments: 0,
    orders: 0,
    crm_proposals: 0,
    crm_leads: 0,
    contacts: 0,
  };
}

/** Apaga, NA ORDEM, os dados de atendimento de UMA organização. */
export async function apagarDadosOperacionaisDaOrg(
  client: SupabaseClient,
  organizationId: string,
): Promise<ResultadoDoApagamento> {
  const counts = contagensZeradas();

  for (const { tabela } of RAIZES_DO_APAGAMENTO) {
    const { count, error } = await client
      .from(tabela)
      .delete({ count: "exact" })
      .eq("organization_id", organizationId);

    if (error) {
      return { ok: false, falha: { tabela, mensagem: error.message }, counts, pdfsRemovidos: 0 };
    }
    counts[tabela] = count ?? 0;
  }

  // D10: os PDFs de proposta (bucket `propostas`, path `<org>/<id>.pdf` —
  // lib/propostas/storage.ts) não têm FK nenhuma que os apague sozinhos;
  let pdfsRemovidos = 0;
  const LOTE = 100;
  for (;;) {
    const { data: arquivos, error: listErr } = await client.storage
      .from("propostas")
      .list(organizationId, { limit: LOTE });
    if (listErr || !arquivos || arquivos.length === 0) break;

    const { error: removeErr } = await client.storage
      .from("propostas")
      .remove(arquivos.map((a) => `${organizationId}/${a.name}`));
    if (removeErr) break;
    pdfsRemovidos += arquivos.length;

    if (arquivos.length < LOTE) break;
  }

  return { ok: true, counts, pdfsRemovidos };
}
