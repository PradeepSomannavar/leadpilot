import type { SupabaseClient } from "@supabase/supabase-js";


interface Root {
  readonly tabela: TabelaOperacional;
  readonly porque: string;
}

export type TabelaOperacional =
  | "messages"
  | "conversations"
  | "calendar_appointments"
  | "orders"
  | "crm_proposals"
  | "crm_leads"
  | "contacts";

export const RAIZES_DO_APAGAMENTO: readonly Root[] = [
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

function countsZeroed(): ContagensApagadas {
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

export async function apagarDadosOperacionaisDaOrg(
  client: SupabaseClient,
  organizationId: string,
): Promise<ResultadoDoApagamento> {
  const counts = countsZeroed();

  for (const { tabela: table } of RAIZES_DO_APAGAMENTO) {
    const { count, error } = await client
      .from(table)
      .delete({ count: "exact" })
      .eq("organization_id", organizationId);

    if (error) {
  return { ok: false, falha: { tabela: table, mensagem: error.message }, counts, pdfsRemovidos: 0 };
    }
    counts[table] = count ?? 0;
  }

  // D10: os PDFs de proposta (bucket `propostas`, path `<org>/<id>.pdf` —
  // lib/propostas/storage.ts) não têm FK nenhuma que os apague sozinhos;
  let removedPdfs = 0;
  const BATCH = 100;
  for (;;) {
    const { data: files, error: listErr } = await client.storage
      .from("propostas")
      .list(organizationId, { limit: BATCH });
    if (listErr || !files || files.length === 0) break;

    const { error: removeErr } = await client.storage
      .from("propostas")
      .remove(files.map((a) => `${organizationId}/${a.name}`));
    if (removeErr) break;
    removedPdfs += files.length;

    if (files.length < BATCH) break;
  }

  return { ok: true, counts, pdfsRemovidos: removedPdfs };
}
