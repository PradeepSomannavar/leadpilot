/** Resolve o wa_id canônico para cartão de contato (vcard). */
import { phoneLookupVariants } from "@/lib/channels/phone-variants";

import type { WahaClient } from "./client";

export interface WahaCheckExistsResult {
  numberExists: boolean;
  chatId?: string | null;
  pn?: string | null;
}

/** Extrai só dígitos do JID retornado (`5531…@c.us` ou `@lid`). */
export function whatsappIdFromCheckResult(r: WahaCheckExistsResult): string | null {
  const raw = r.pn ?? r.chatId;
  if (!raw) return null;
  const user = raw.split("@")[0] ?? "";
  const digits = user.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Endereço de ENVIO que o WAHA devolveu. A doc manda usar `chatId` cru: */
export function sendChatIdFromCheckResult(r: WahaCheckExistsResult): string | null {
  if (!r.numberExists) return null;
  const jid = r.chatId?.trim() ?? "";
  if (jid.endsWith("@lid") || jid.endsWith("@c.us") || jid.endsWith("@s.whatsapp.net")) {
    return jid;
  }
  const id = whatsappIdFromCheckResult(r);
  return id ? `${id}@c.us` : null;
}

/** Memo do check-exists POSITIVO, por (sessão, dígitos). */
export const TTL_DO_MEMO_CHECK_EXISTS_MS = 10 * 60_000;
export const TETO_DO_MEMO_CHECK_EXISTS = 5000;

const _memoCheckExists = new Map<string, { at: number; r: WahaCheckExistsResult }>();

/** Esvazia o memo. Usado pelos testes. */
export function limparMemoCheckExists(): void {
  _memoCheckExists.clear();
}

async function firstExistingOnWhatsapp(
  client: WahaClient,
  session: string,
  phone: string,
): Promise<WahaCheckExistsResult | null> {
  const chave = `${session}\u0000${phone.replace(/\D/g, "")}`;
  const memo = _memoCheckExists.get(chave);
  if (memo && Date.now() - memo.at < TTL_DO_MEMO_CHECK_EXISTS_MS) return memo.r;

  const r = await consultarVariantes(client, session, phone);
  _memoCheckExists.delete(chave);
  if (r) {
    // Map itera na ordem de inserção: a primeira chave é a mais antiga.
    if (_memoCheckExists.size >= TETO_DO_MEMO_CHECK_EXISTS) {
      _memoCheckExists.delete(_memoCheckExists.keys().next().value!);
    }
    _memoCheckExists.set(chave, { at: Date.now(), r });
  }
  return r;
}

async function consultarVariantes(
  client: WahaClient,
  session: string,
  phone: string,
): Promise<WahaCheckExistsResult | null> {
  const tried = new Set<string>();
  for (const variant of phoneLookupVariants(phone)) {
    const digits = variant.replace(/\D/g, "");
    if (!digits || tried.has(digits)) continue;
    tried.add(digits);
    try {
      const r = await client.checkContactExists(session, digits);
      if (r.numberExists && (sendChatIdFromCheckResult(r) || whatsappIdFromCheckResult(r))) {
        return r;
      }
    } catch {
      // ponytail: falha na consulta não bloqueia envio — adapter cai no wa_id bruto
    }
  }
  return null;
}

/**
 * Dígitos do JID de TELEFONE que o check-exists devolveu — `null` quando o único
 * endereço é `@lid`.
 */
export function phoneJidDigitsFromCheckResult(r: WahaCheckExistsResult): string | null {
  if (!r.numberExists) return null;
  for (const jid of [r.pn, r.chatId]) {
    if (!jid) continue;
    const [user, server] = jid.split("@");
    if (server !== "c.us" && server !== "s.whatsapp.net") continue;
    // `5531…:12@s.whatsapp.net` — o sufixo `:N` é o aparelho, não o número.
    const digits = (user ?? "").split(":")[0]!.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) return digits;
  }
  return null;
}

/**
 * O número, em dígitos, pelo qual o WhatsApp endereça este telefone — o que
 * uma ligação precisa discar.
 */
export async function resolvePhoneJidDigitsForCall(
  client: WahaClient,
  session: string,
  phone: string,
): Promise<string | null> {
  const r = await firstExistingOnWhatsapp(client, session, phone);
  return r ? phoneJidDigitsFromCheckResult(r) : null;
}

/**
 * O número tem conta no WhatsApp? Basta UMA grafia existir (o nono dígito no
 * Brasil). Diferente das funções acima, aqui FALHA não é "não":
 */
export async function numeroTemContaNoWhatsapp(
  client: WahaClient,
  session: string,
  phone: string,
): Promise<boolean | null> {
  let falhou = false;
  const tried = new Set<string>();
  for (const variant of phoneLookupVariants(phone)) {
    const digits = variant.replace(/\D/g, "");
    if (!digits || tried.has(digits)) continue;
    tried.add(digits);
    try {
      if ((await client.checkContactExists(session, digits)).numberExists) return true;
    } catch {
      falhou = true;
    }
  }
  return falhou ? null : false;
}

/** Consulta WAHA; null = não achou ou falhou (caller usa fallback). */
export async function resolveWhatsappIdForContactCard(
  client: WahaClient,
  session: string,
  phone: string,
): Promise<string | null> {
  const r = await firstExistingOnWhatsapp(client, session, phone);
  return r ? whatsappIdFromCheckResult(r) : null;
}

/** Destino de envio alinhado ao que o WhatsApp realmente endereça. */
export async function resolveCanonicalCusChatId(
  client: WahaClient,
  session: string,
  chatId: string,
): Promise<string> {
  if (!chatId.endsWith("@c.us")) return chatId;
  const digits = chatId.slice(0, -"@c.us".length).replace(/\D/g, "");
  const variants = phoneLookupVariants(digits).length;
  if (variants < 2) {
    return chatId;
  }
  const r = await firstExistingOnWhatsapp(client, session, digits);
  return (r && sendChatIdFromCheckResult(r)) || chatId;
}
