import type { SupabaseClient } from "@supabase/supabase-js";

import { lerGuardarHistorico } from "@/lib/channels/acervo-do-historico";
import {
  fichaDoCrmParaOChat,
  telefonesDoChatParaFicha,
  type EscopoDaImportacao,
} from "@/lib/channels/historico/fichas-do-crm";
import { getWahaClient } from "@/lib/waha/client";
import { ehReacao, parseChatId, resolveMessageType, type WahaPayload } from "@/lib/waha/ingest";

export interface PreviaDoHistorico {
  conversas: number;
  mensagens: number;
  audios: number;
  imagens: number;
  desde: string;
  parcial: boolean;
}

export const TETO_DE_CHAMADAS_DA_PREVIA = 100;

const PAGE_OF_CONVERSATIONS = 50;
const PAGE_OF_MESSAGES = 100;
const SECONDS_BY_DAY = 86_400;

export interface CanalDaPrevia {
  paginaDeConversas(
    session: string,
    opts: { limit: number; offset: number },
  ): Promise<{ conversas: Array<{ chatId: string; ultimaEm: number | null; posicao: number }>; lidas: number }>;
  paginaDeMensagens(
    session: string,
    chatId: string,
    opts: { limit: number; offset: number; desde: number },
  ): Promise<{ mensagens: WahaPayload[]; lidas: number }>;
  resolvePhoneForLid?(session: string, lid: string): Promise<string | null>;
}

export interface SessaoDoHistorico {
  guardarHistorico: boolean;
  nomeNoCanal: string | null;
}

export async function lerSessaoDoHistorico(
  db: SupabaseClient,
  organizationId: string,
  channelId: string,
): Promise<SessaoDoHistorico | null> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("metadata, waha_session_name")
    .eq("organization_id", organizationId)
    .eq("id", channelId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) throw new Error(`sessao_leitura: ${error.message}`);
  if (!data) return null;
  const row = data as { metadata?: unknown; waha_session_name?: string | null };
  return { guardarHistorico: lerGuardarHistorico(row.metadata), nomeNoCanal: row.waha_session_name ?? null };
}

export async function calcularPrevia(
  admin: SupabaseClient,
  organizationId: string,
  scope: EscopoDaImportacao,
  nameInChannel: string,
  days: number,
  opts: { canal?: CanalDaPrevia; agora?: number; tetoDeChamadas?: number } = {},
): Promise<PreviaDoHistorico> {
  const channel = opts.canal ?? getWahaClient();
  if (!channel) throw new Error("canal_nao_configurado");
  const limitLocal = opts.tetoDeChamadas ?? TETO_DE_CHAMADAS_DA_PREVIA;
  const since = Math.floor((opts.agora ?? Date.now()) / 1000) - days * SECONDS_BY_DAY;
  const r: PreviaDoHistorico = {
    conversas: 0,
    mensagens: 0,
    audios: 0,
    imagens: 0,
    desde: new Date(since * 1000).toISOString(),
    parcial: false,
  };
  let calls = 0;
  const fits = () => {
    if (calls < limitLocal) return true;
    r.parcial = true;
    return false;
  };

  const countMessages = async (
    chatId: string,
    first?: { mensagens: WahaPayload[]; lidas: number },
  ): Promise<boolean> => {
    let page = first;
    for (let offset = 0; ; ) {
      if (!page) {
        if (!fits()) return false;
        calls += 1;
        page = await channel.paginaDeMensagens(nameInChannel, chatId, {
          limit: PAGE_OF_MESSAGES,
          offset,
          desde: since,
        });
      }
      if (page.lidas === 0) return true;
      for (const p of page.mensagens) {
        if (!p.id || ehReacao(p)) continue;
        r.mensagens += 1;
        const typeLocal = resolveMessageType(p);
        if (typeLocal === "audio") r.audios += 1;
        else if (typeLocal === "image") r.imagens += 1;
      }
      offset += page.lidas;
      page = undefined;
    }
  };

  const inWindow: string[] = [];
  for (let offset = 0; ; ) {
    if (!fits()) break;
    calls += 1;
    const pageLocal = await channel.paginaDeConversas(nameInChannel, { limit: PAGE_OF_CONVERSATIONS, offset });
    if (pageLocal.lidas === 0) break;
    for (const c of pageLocal.conversas) {
      if (c.ultimaEm === null || c.ultimaEm >= since) inWindow.push(c.chatId);
    }
    offset += pageLocal.lidas;
  }
  if (scope === "todos") r.conversas = inWindow.length;
  if (r.parcial) return r;

  if (scope === "todos") {
    for (const chatId of inWindow) {
      if (!(await countMessages(chatId))) return r;
    }
    return r;
  }

  for (const chatId of inWindow) {
    if (!fits()) return r;
    const lid = parseChatId(chatId).lid;
    let phoneOfLid: string | null = null;
    if (lid && channel.resolvePhoneForLid) {
      if (!fits()) return r;
      calls += 1;
      phoneOfLid = await channel.resolvePhoneForLid(nameInChannel, lid);
    }
    if (!fits()) return r;
    calls += 1;
    const firstLocal = await channel.paginaDeMensagens(nameInChannel, chatId, {
      limit: PAGE_OF_MESSAGES,
      offset: 0,
      desde: since,
    });
    const record = await fichaDoCrmParaOChat(admin, {
      organizationId,
      telefones: telefonesDoChatParaFicha(chatId, phoneOfLid, firstLocal.mensagens),
      lid,
    });
    if (!record) continue;
    r.conversas += 1;
    if (!(await countMessages(chatId, firstLocal))) return r;
  }
  return r;
}
