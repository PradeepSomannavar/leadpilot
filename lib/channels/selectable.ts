/** A lista de canais que uma tela pode OFERECER como destino. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoCanal } from "@/lib/channels/estado";
import { lerModoDeAcessoDaIa, lerNumerosDeTeste } from "@/lib/ai/elegibilidade/pre-go-live";
import type { AcessoDaAiDoCanal } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "./archived";
import { PROVIDERS_DE_MENSAGEM, capabilitiesOf, transportaMensagem } from "./capabilities";
import type { ProviderDeMensagem } from "./types";

/** Um canal oferecível como destino, já com o rótulo resolvido para a tela. */
export interface SelectableChannel {
  id: string;
  display_name: string;
  status: string;
  phone_number: string | null;
  /** O canal manda TEXTO LIVRE a qualquer hora? */
  aceitaMensagemLivre: boolean;
  /**
   * O canal devolve a venda à Meta pela conversa (capability `reportaConversao`)?
   * É o que decide se a chave "Enviar vendas pelo canal da conversa" tem o que …
   */
  reportaConversao: boolean;
  /**
   * A IA consegue responder com NOTA DE VOZ por este canal (capability
   * `voiceNote` diferente de `none`)? A tela do agente usa para avisar, ao lado …
   */
  enviaNotaDeVoz: boolean;
  /**
   * Como o acesso da IA está NESTE canal — modo e quantos números de teste estão
   * autorizados.
   */
  acessoDaAi: AcessoDaAiDoCanal;
}

// `provider` entra no `select` por causa de `aceitaMensagemLivre`. Ele é lido
// aqui e MORRE aqui: o DTO leva a capacidade, nunca o nome do provedor.
const COLUNAS = "id, display_name, status, phone_number, waha_session_name, provider, metadata";

interface LinhaCanal {
  id: string;
  display_name: string | null;
  status: string;
  phone_number: string | null;
  waha_session_name: string | null;
  provider: string | null;
  metadata: Record<string, unknown> | null;
}

/** A capacidade de mandar texto livre, resolvida sem deixar o erro escapar. */
function aceitaMensagemLivre(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).freeformOutsideWindow;
  } catch {
    return false;
  }
}

/** Mesma régua de `aceitaMensagemLivre`: provedor desconhecido deste build responde `false`. */
function reportaConversao(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).reportaConversao;
  } catch {
    return false;
  }
}

/** Mesma régua: provedor desconhecido deste build responde `false` (não promete voz). */
function enviaNotaDeVoz(provider: string | null): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).voiceNote !== "none";
  } catch {
    return false;
  }
}

/**
 * Canais ativos da organização, do mais antigo para o mais novo (ordem estável:
 * um dropdown que embaralha a cada render faz o operador clicar no item errado).
 */
export async function listSelectableChannels(
  db: SupabaseClient,
  organizationId: string,
): Promise<SelectableChannel[]> {
  const base = () =>
    db
      .from("channel_sessions")
      .select(COLUNAS)
      .eq("organization_id", organizationId)
      // Esta é a FONTE ÚNICA dos seletores de "Número conectado" — e alimenta
      // também `lib/ai/agents/first-publication.ts` (que amarra o primeiro
      // agente publicado a `canais[0]`) e o retrato de
      // `app/api/v1/system/instalacao/route.ts` (que conta canal conectado).
      // Uma linha de chamada de voz (spec 18) aqui vira número escolhível,
      // agente preso a um canal mudo e "1 canal conectado" numa instalação com
      // zero canal de mensagem.
      .in("provider", [...PROVIDERS_DE_MENSAGEM]);

  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).order("created_at", { ascending: true }),
    () => base().order("created_at", { ascending: true }),
  );
  if (error) throw new Error(`channel_sessions_list_failed: ${error.message ?? "unknown"}`);

  return ((data ?? []) as LinhaCanal[]).map((c) => ({
    id: c.id,
    // ⚠️ `waha_session_name` SAIU DESTA CADEIA. Ele era o segundo degrau, e o
    // resultado aparecia na tela:
    display_name: nomeDoCanal(c),
    status: c.status,
    phone_number: c.phone_number ?? null,
    aceitaMensagemLivre: aceitaMensagemLivre(c.provider),
    reportaConversao: reportaConversao(c.provider),
    enviaNotaDeVoz: enviaNotaDeVoz(c.provider),
    acessoDaAi: {
      // O MESMO leitor do runtime (`gate.ts` → `lerModoDeAcessoDaIa`):
      mode: lerModoDeAcessoDaIa(c.metadata),
      testNumbersCount: lerNumerosDeTeste(c.metadata).length,
    },
  }));
}
