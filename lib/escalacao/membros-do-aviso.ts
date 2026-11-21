/**
 * O WHATSAPP DE CADA MEMBRO DA EQUIPE — de onde o aviso tira o telefone do
 * responsável (#3803).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { idsDaCadeiaDoAviso, modoDoDestinoDoAviso, resolverDestinoDoAviso } from "./destino-do-aviso";
import { normalizarTelefoneDeAviso, telefoneDeAvisoValido } from "./estado-do-aviso";

/** A linha da conversa, reduzida ao que a cadeia lê. */
export type ConversaDoMundoDoAviso = {
  assigned_to_user_id: string | null;
  assignee_kind: string | null;
};
/** A linha do negócio aberto do contato. */
export type NegocioDoMundoDoAviso = { owner_user_id: string | null; owner_kind: string | null };
/** A linha do contato. */
export type ContatoDoMundoDoAviso = { carteira_user_id: string | null };

/** O mundo que a resolução precisa, já lido. */
export interface MundoDoAviso {
  conversa: ConversaDoMundoDoAviso | null;
  negocio: NegocioDoMundoDoAviso | null;
  contato: ContatoDoMundoDoAviso | null;
  /** `user_id` → WhatsApp do perfil do membro (ou `null` quando não cadastrou). */
  whatsapps: Map<string, string | null>;
}

/** O que o membro digitou, na forma que o banco aceita. */
export function normalizarWhatsappDoMembro(bruto: string): string {
  return normalizarTelefoneDeAviso(bruto);
}

/** O WhatsApp de um membro é usável? */
export function whatsappDoMembroValido(bruto: string | null | undefined): boolean {
  return telefoneDeAvisoValido(bruto);
}

/** Os telefones dos membros pedidos, em UMA consulta. */
export async function carregaWhatsappsDosMembros(
  admin: SupabaseClient,
  organizationId: string,
  userIds: readonly string[],
): Promise<Map<string, string | null>> {
  const mapa = new Map<string, string | null>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return mapa;
  // ⚠️ `organization_id` filtrado À MÃO: service role bypassa a RLS.
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, whatsapp_e164")
    .eq("organization_id", organizationId)
    .is("revoked_at", null)
    .in("user_id", ids);
  if (error) throw new Error(error.message);
  for (const linha of (data ?? []) as Array<{ user_id: string; whatsapp_e164: string | null }>) {
    mapa.set(linha.user_id, whatsappDoMembroValido(linha.whatsapp_e164) ? linha.whatsapp_e164 : null);
  }
  return mapa;
}

/**
 * Lê o mundo do aviso: conversa, negócio ABERTO do contato, carteira dele e o
 * WhatsApp dos três elos.
 */
export async function carregaMundoDoAviso(
  admin: SupabaseClient,
  entrada: { organizationId: string; conversationId: string | null; contactId: string | null },
): Promise<MundoDoAviso> {
  const { organizationId, conversationId, contactId } = entrada;

  const [conversa, contato, negocio] = await Promise.all([
    conversationId
      ? admin
          .from("conversations")
          .select("assigned_to_user_id, assignee_kind")
          .eq("organization_id", organizationId)
          .eq("id", conversationId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    contactId
      ? admin
          .from("contacts")
          .select("carteira_user_id")
          .eq("organization_id", organizationId)
          .eq("id", contactId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    contactId
      ? admin
          .from("crm_leads")
          .select("owner_user_id, owner_kind")
          .eq("organization_id", organizationId)
          .eq("contact_id", contactId)
          .eq("status", "open")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  // Falha de leitura NÃO derruba o aviso: quem chama trata cada linha ausente
  // como "este elo não existe", e a cadeia cai no número da empresa.
  if (conversa.error || contato.error || negocio.error) {
    const linhaConversa = conversa.error ? null : (conversa.data as ConversaDoMundoDoAviso | null);
    const linhaContato = contato.error ? null : (contato.data as ContatoDoMundoDoAviso | null);
    const linhaNegocio = negocio.error ? null : (negocio.data as NegocioDoMundoDoAviso | null);
    return {
      conversa: linhaConversa,
      negocio: linhaNegocio,
      contato: linhaContato,
      whatsapps: new Map(),
    };
  }

  const mundo: MundoDoAviso = {
    conversa: (conversa.data as ConversaDoMundoDoAviso | null) ?? null,
    negocio: (negocio.data as NegocioDoMundoDoAviso | null) ?? null,
    contato: (contato.data as ContatoDoMundoDoAviso | null) ?? null,
    whatsapps: new Map(),
  };
  const ids = idsDaCadeiaDoAviso(mundo);
  mundo.whatsapps = await carregaWhatsappsDosMembros(admin, organizationId, ids);
  return mundo;
}

/** A resolução com o mundo já lido — o atalho que os dois adapters usam. */
export function destinoDoAvisoComMundo(
  config: Record<string, unknown> | null | undefined,
  mundo: MundoDoAviso,
) {
  return resolverDestinoDoAviso({
    config,
    conversa: mundo.conversa,
    negocio: mundo.negocio,
    contato: mundo.contato,
    whatsapps: mundo.whatsapps,
  });
}

/**
 * A DECISÃO de quem recebe, com o mundo lido só quando ele é necessário — o
 * ponto único dos DOIS avisos (caso e proposta).
 */
export async function resolveDestinoDoEnvio(entrada: {
  config: Record<string, unknown> | null | undefined;
  organizationId: string;
  conversationId: string | null;
  contactId: string | null;
  carregaMundo?: (pedido: {
    organizationId: string;
    conversationId: string | null;
    contactId: string | null;
  }) => Promise<MundoDoAviso>;
  /** Rótulo do log. `"caso"` ou `"proposta"`. */
  aviso: "caso" | "proposta";
}): Promise<ReturnType<typeof resolverDestinoDoAviso>> {
  const { config, organizationId, conversationId, contactId, carregaMundo, aviso } = entrada;
  if (modoDoDestinoDoAviso(config) === "responsavel" && carregaMundo) {
    try {
      const mundo = await carregaMundo({ organizationId, conversationId, contactId });
      return destinoDoAvisoComMundo(config, mundo);
    } catch (err) {
      logger.warn(`[aviso-de-${aviso}] destino do responsável não pôde ser lido; usando o número da empresa`, {
        organizationId,
        causa: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return destinoDoAvisoComMundo(config, {
    conversa: null,
    negocio: null,
    contato: null,
    whatsapps: new Map(),
  });
}
