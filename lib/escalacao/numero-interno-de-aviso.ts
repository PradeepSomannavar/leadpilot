/** O NÚMERO DE AVISOS É INTERNO — NÃO VIRA CONVERSA DE CLIENTE. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";

/** A identidade que o ingestor já resolveu do chat. */
export interface ChatIdentidade {
  /** `phone` | `lid` | `group` | `unknown`, na nomenclatura do ingestor. */
  kind: string;
  /** E.164 com `+`, quando o chat traz telefone. */
  phone: string | null;
  /** O identificador opaco do destinatário em modo privacidade, só dígitos. */
  lid: string | null;
}

/** A configuração, reduzida ao que o corte precisa. */
export interface NumeroInternoDeAviso {
  /** `config_aviso_de_caso.telefone_destino`, E.164. */
  destino: string | null;
  /** `config_aviso_de_caso.destino_jid` — o endereço que o transporte resolveu. */
  jid: string | null;
  respostaWhatsappHabilitada?: boolean;
  /** `config_aviso_de_caso.channel_session_id` — a conexão que envia os avisos. */
  sessaoId?: string | null;
  /**
   * `config_aviso_de_caso.destino_modo` (#3900). Só `responsavel` muda a leitura
   * do destino; ausente/`fixo` é o comportamento de sempre.
   */
  destinoModo?: string | null;
  /** `user_organizations.whatsapp_e164` dos membros ATIVOS (#3900). */
  whatsappsDaEquipe?: readonly (string | null)[] | null;
}

/** 30 s — o mesmo horizonte do memo da marca. */
export const TTL_DO_CACHE_MS = 30_000;

const _cache = new Map<string, { at: number; valor: NumeroInternoDeAviso }>();

/** Esvazia o memo. Usado pelos testes e por quem grava a configuração. */
export function limparCacheDoNumeroInterno(): void {
  _cache.clear();
  _cacheDaAgenda.clear();
}

const _cacheDaAgenda = new Map<string, { at: number; valor: string | null }>();

/**
 * O número PRÓPRIO do aviso de agendamento (0753), quando ele não reusa o do
 * aviso de caso — memoizado como o outro. Nunca lança.
 */
export async function lerNumeroDoAvisoDeAgendamento(
  db: SupabaseClient,
  organizationId: string,
): Promise<string | null> {
  const agora = Date.now();
  const emCache = _cacheDaAgenda.get(organizationId);
  if (emCache && agora - emCache.at < TTL_DO_CACHE_MS) return emCache.valor;
  try {
    const r = await db
      .from("config_aviso_de_agendamento")
      .select("usa_numero_do_aviso_de_caso, telefone_destino")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    const linha = r.data as { usa_numero_do_aviso_de_caso?: boolean | null; telefone_destino?: string | null } | null;
    const valor = linha && linha.usa_numero_do_aviso_de_caso === false ? (linha.telefone_destino ?? null) : null;
    _cacheDaAgenda.set(organizationId, { at: agora, valor });
    return valor;
  } catch (err) {
    // Mesma decisão da leitura do aviso de caso: aberta na ação, nomeada no log.
    logger.warn("[aviso-interno] não foi possível ler o número do aviso de agendamento", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** O chat é o número próprio do aviso de agendamento? Pura. */
export function ehOChatDoAvisoDeAgendamento(parsed: ChatIdentidade, destino: string | null): boolean {
  if (!destino) return false;
  return (parsed.kind === "phone" || parsed.kind === "lid") && !!parsed.phone &&
    phoneLookupVariants(destino).includes(parsed.phone);
}

/** A REGRA, pura e testável: este chat é o número interno de avisos? */
export function ehOChatDoAviso(parsed: ChatIdentidade, cfg: NumeroInternoDeAviso): boolean {
  if (!cfg.destino && !cfg.jid) return false;

  // Em modo privacidade (`@lid`) o ingestor do canal preenche `phone` com o
  // `_data.key.remoteJidAlt` do payload — e é por ele que o número cadastrado …
  if ((parsed.kind === "phone" || parsed.kind === "lid") && parsed.phone && cfg.destino &&
      phoneLookupVariants(cfg.destino).includes(parsed.phone)) {
    return true;
  }

  // Sem o telefone alternativo, o `@lid` só casa pelo JID, que só é conhecido
  // depois de um aviso enviado a esse endereço — esse buraco está declarado no …
  if (parsed.kind === "lid" && parsed.lid && cfg.jid) {
    return cfg.jid === `${parsed.lid}@lid`;
  }

  return false;
}

/** O DESTINO DO AVISO É O WHATSAPP DE UM MEMBRO DA EQUIPE? (#3900) */
export function destinoDoAvisoEhDeMembroDaEquipe(cfg: NumeroInternoDeAviso): boolean {
  if (cfg.destinoModo !== "responsavel" || !cfg.destino) return false;
  const doDestino = phoneLookupVariants(cfg.destino);
  for (const numero of cfg.whatsappsDaEquipe ?? []) {
    if (!numero) continue;
    if (phoneLookupVariants(numero).some((variante) => doDestino.includes(variante))) return true;
  }
  return false;
}

/** Os WhatsApps dos membros ATIVOS da organização — uma linha por vínculo. */
async function lerWhatsappsDaEquipeDaOrg(
  db: SupabaseClient,
  organizationId: string,
): Promise<readonly string[] | null> {
  try {
    // `revoked_at is null` porque quem saiu da equipe não recebe aviso: o número
    // que ficou na linha não é mais destino de ninguém.
    const r = await db
      .from("user_organizations")
      .select("whatsapp_e164")
      .eq("organization_id", organizationId)
      .is("revoked_at", null)
      .not("whatsapp_e164", "is", null);
    if (r.error) throw new Error(r.error.message);
    const linhas = (r.data ?? []) as Array<{ whatsapp_e164: string | null }>;
    return linhas.map((l) => l.whatsapp_e164).filter((n): n is string => typeof n === "string" && n !== "");
  } catch (err) {
    logger.warn("[aviso-interno] não foi possível ler os WhatsApps da equipe", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** A configuração da organização, memoizada por 30 s. Nunca lança. */
export async function lerNumeroInternoDeAviso(
  db: SupabaseClient,
  organizationId: string,
): Promise<NumeroInternoDeAviso> {
  const agora = Date.now();
  const emCache = _cache.get(organizationId);
  if (emCache && agora - emCache.at < TTL_DO_CACHE_MS) return emCache.valor;

  // ⚠️ `ligado` NÃO entra no `select` nem no `where` — ver o cabeçalho.
  let data: unknown = null;
  try {
    const r = await db
      .from("config_aviso_de_caso")
      .select("telefone_destino, destino_jid, resposta_whatsapp_habilitada, channel_session_id, destino_modo")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    data = r.data;
  } catch (err) {
    // ABERTA na ação (a mensagem segue o caminho normal) e NOMEADA no log:
    logger.warn("[aviso-interno] não foi possível ler o número interno de avisos", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return { destino: null, jid: null, respostaWhatsappHabilitada: false, sessaoId: null };
  }

  const linha = data as {
    telefone_destino?: string | null;
    destino_jid?: string | null;
    resposta_whatsapp_habilitada?: boolean | null;
    channel_session_id?: string | null;
    destino_modo?: string | null;
  } | null;
  const modo = linha?.destino_modo ?? null;
  const valor: NumeroInternoDeAviso = {
    destino: linha?.telefone_destino ?? null,
    jid: linha?.destino_jid ?? null,
    respostaWhatsappHabilitada: linha?.resposta_whatsapp_habilitada === true,
    sessaoId: linha?.channel_session_id ?? null,
    destinoModo: modo,
    // Só o modo `responsavel` precisa saber quem são os membros: em `fixo` o
    // destino é o número da empresa e não há exceção a aplicar (#3900).
    whatsappsDaEquipe: modo === "responsavel" ? await lerWhatsappsDaEquipeDaOrg(db, organizationId) : null,
  };
  _cache.set(organizationId, { at: agora, valor });
  return valor;
}

/** O CINTO DE SEGURANÇA, pela FICHA do contato — nunca a defesa principal. */
export async function ehContatoDoNumeroInterno(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<boolean> {
  const cfg = await lerNumeroInternoDeAviso(db, organizationId);
  const daAgenda = await lerNumeroDoAvisoDeAgendamento(db, organizationId);
  if (!cfg.destino && !cfg.jid && !daAgenda) return false;

  // Mesmo `try` da leitura acima, e pela mesma razão: o CINTO não pode ser o
  // que derruba a cadeia de efeitos que ele existe para proteger.
  let data: unknown = null;
  try {
    const r = await db
      .from("contacts")
      .select("phone_number, wa_lid")
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    data = r.data;
  } catch (err) {
    logger.warn("[aviso-interno] cinto de segurança não pôde ler o contato", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
  if (!data) return false;

  const linha = data as { phone_number?: string | null; wa_lid?: string | null };
  const chat: ChatIdentidade = {
    kind: linha.phone_number ? "phone" : "lid",
    phone: linha.phone_number ?? null,
    lid: linha.wa_lid ?? null,
  };
  // #3900: o destino em `responsavel` é o celular de um membro da equipe, e ele
  // pode ser cliente.
  const doAvisoDeCaso = !destinoDoAvisoEhDeMembroDaEquipe(cfg) && ehOChatDoAviso(chat, cfg);
  return doAvisoDeCaso || ehOChatDoAvisoDeAgendamento(chat, daAgenda);
}

/** A pergunta que os ingestores fazem, com a leitura já resolvida. */
export async function ehNumeroInternoDeAviso(
  db: SupabaseClient,
  organizationId: string,
  parsed: ChatIdentidade,
): Promise<boolean> {
  // Atalho barato: grupo e formato desconhecido nunca são o número de aviso, e
  // perguntar ao banco por eles gastaria a consulta quente à toa.
  if (parsed.kind !== "phone" && parsed.kind !== "lid") return false;
  if (ehOChatDoAviso(parsed, await lerNumeroInternoDeAviso(db, organizationId))) return true;
  return ehOChatDoAvisoDeAgendamento(parsed, await lerNumeroDoAvisoDeAgendamento(db, organizationId));
}

/** O rastro do descarte: uma linha de log e o contador da configuração. */
export async function registrarMensagemIgnorada(
  db: SupabaseClient,
  organizationId: string,
  contexto: { direction: "inbound" | "outbound"; sessionId: string | null },
): Promise<void> {
  logger.info("[ingest] mensagem do número interno de avisos ignorada", {
    organizationId,
    direction: contexto.direction,
    sessionId: contexto.sessionId,
  });
  try {
    const { error } = await db.rpc("fn_contar_mensagem_ignorada" as never, {
      p_org: organizationId,
    } as never);
    if (error) {
      logger.warn("[aviso-interno] contador de mensagens ignoradas não avançou", {
        organizationId,
        causa: error.message,
      });
    }
  } catch (err) {
    logger.warn("[aviso-interno] contador de mensagens ignoradas não avançou", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
}
