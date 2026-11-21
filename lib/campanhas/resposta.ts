/** A RESPOSTA do contato volta para a campanha que falou com ele. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ATRIBUICAO_PADRAO_HORAS, janelaDeAtribuicaoMs, lerConfiguracao } from "./configuracao";

/** Janela de atribuição de resposta — o DEFAULT. */
export const JANELA_DE_ATRIBUICAO_MS = ATRIBUICAO_PADRAO_HORAS * 60 * 60 * 1000;

/** Estados que uma resposta pode promover. Quem não saiu não "respondeu". */
const PROMOVIVEIS = new Set(["sent", "delivered", "read"]);

export interface DestinatarioCandidato {
  id: string;
  status: string;
  sent_at: string | null;
  replied_at: string | null;
}

/** Qual destinatário essa mensagem responde — puro. */
export function destinatarioQueEssaRespostaFecha(
  candidatos: readonly DestinatarioCandidato[],
  recebidoEm: Date,
  janelaMs: number = JANELA_DE_ATRIBUICAO_MS,
): DestinatarioCandidato | null {
  const piso = recebidoEm.getTime() - janelaMs;
  let escolhido: DestinatarioCandidato | null = null;
  let maisRecente = -Infinity;

  for (const c of candidatos) {
    if (c.replied_at !== null) continue;
    if (!c.sent_at) continue;
    if (!PROMOVIVEIS.has(c.status)) continue;
    const quando = new Date(c.sent_at).getTime();
    if (Number.isNaN(quando)) continue;
    // Enviada DEPOIS da resposta não é o que a resposta responde — acontece
    // quando o ack e o inbound chegam quase juntos.
    if (quando > recebidoEm.getTime()) continue;
    if (quando < piso) continue;
    if (quando > maisRecente) {
      maisRecente = quando;
      escolhido = c;
    }
  }

  return escolhido;
}

export interface ResumoDaResposta {
  /** `true` quando alguma linha foi carimbada. */
  atribuiu: boolean;
  /** Quantos destinatários pendentes foram fechados por opt-out. */
  optOut: number;
}

/**
 * Carimba a resposta e, se o contato passou a estar bloqueado, fecha o que ainda
 * iria para ele.
 */
export async function aplicarRespostaNaCampanha(
  admin: SupabaseClient,
  entrada: { organizationId: string; contactId: string; recebidoEm: Date },
): Promise<ResumoDaResposta> {
  const { organizationId, contactId, recebidoEm } = entrada;

  // Contato pessoal (spec 21, caminho 6): a resposta dele não carimba NADA —
  // nem `replied_at`, nem saída.
  const { data: contato, error: contatoErro } = await admin
    .from("contacts")
    .select("is_personal")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (contatoErro) throw new Error(`campaign reply: reading the contact — ${contatoErro.message}`);
  if ((contato as { is_personal?: boolean } | null)?.is_personal === true) {
    return { atribuiu: false, optOut: 0 };
  }

  // A janela vem da ORGANIZAÇÃO, com o default do produto quando ninguém
  // escolheu. Ler config nunca derruba a atribuição:
  const { data: org } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  const janelaMs = janelaDeAtribuicaoMs(lerConfiguracao((org as { settings?: unknown } | null)?.settings));
  const piso = new Date(recebidoEm.getTime() - janelaMs).toISOString();

  const { data, error } = await admin
    .from("campaign_recipients")
    .select("id, status, sent_at, replied_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .is("replied_at", null)
    .not("sent_at", "is", null)
    .gte("sent_at", piso)
    .order("sent_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(`campaign reply: read — ${error.message}`);

  const alvo = destinatarioQueEssaRespostaFecha(
    (data ?? []) as unknown as DestinatarioCandidato[],
    recebidoEm,
    janelaMs,
  );

  let atribuiu = false;
  if (alvo) {
    const { data: carimbadas } = await admin
      .from("campaign_recipients")
      .update({ replied_at: recebidoEm.toISOString(), status: "replied" })
      .eq("id", alvo.id)
      .is("replied_at", null)
      .select("id");
    atribuiu = (carimbadas ?? []).length > 0;
  }

  const optOut = await fecharPorOptOut(admin, organizationId, contactId, recebidoEm);
  return { atribuiu, optOut };
}

/**
 * Se a ingestão marcou o contato como bloqueado, nenhuma campanha fala mais com
 * ele — e as linhas que ainda esperavam viram `opted_out`, com o carimbo.
 */
async function fecharPorOptOut(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  agora: Date,
): Promise<number> {
  const { data: contato } = await admin
    .from("contacts")
    .select("is_blocked")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (!(contato as { is_blocked?: boolean } | null)?.is_blocked) return 0;

  const { data } = await admin
    .from("campaign_recipients")
    .update({
      status: "opted_out",
      opted_out_at: agora.toISOString(),
      eligibility_status: "excluded",
      exclusion_reason: "opt_out",
    })
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .in("status", ["pending", "queued", "sending", "sent", "delivered", "read", "replied"])
    .select("id");
  return (data ?? []).length;
}
