/** Valida o token do Datafy ANTES de gravar a sessão (recorte do #1130, @vgamkt). */
import { graphPartnerRootUrl } from "./credentials";

export type ValidacaoGraphPartner =
  | {
      ok: true;
      phoneNumberId: string;
      wabaId: string;
      displayPhoneNumber: string | null;
      verifiedName: string | null;
    }
  | { ok: false; motivo: string };

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function validateGraphPartnerCredentials(input: {
  token: string;
  rootUrl?: string;
}): Promise<ValidacaoGraphPartner> {
  const token = input.token.trim();
  if (!token) return { ok: false, motivo: "Enter the Datafy token." };

  const root = (input.rootUrl?.trim() || graphPartnerRootUrl()).replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${token}` };

  let me: Response;
  try {
    me = await fetch(`${root}/me`, { headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    // Rede caída não é token errado — dizer "token inválido" mandaria o
    // operador trocar um token que estava certo.
    return { ok: false, motivo: "Couldn't reach Datafy. Try again." };
  }

  if (me.status === 401 || me.status === 403) {
    return { ok: false, motivo: "Token refused by Datafy." };
  }
  if (!me.ok) return { ok: false, motivo: `O Datafy respondeu ${me.status}.` };

  const corpo = (await me.json().catch(() => null)) as Record<string, unknown> | null;
  const phoneNumberId = texto(corpo?.phone_number_id);
  const wabaId = texto(corpo?.waba_id);
  if (!phoneNumberId || !wabaId) {
    return { ok: false, motivo: "The token didn't return the number or the account (WABA)." };
  }

  // O número responde? `error` no corpo com HTTP 200 é comportamento real da
  // Graph API, por isso a checagem olha os dois. Falhar aqui não recusa:
  let displayPhoneNumber: string | null = null;
  let verifiedName: string | null = null;
  try {
    const numero = await fetch(
      `${root}/v1/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    const detalhe = (await numero.json().catch(() => null)) as Record<string, unknown> | null;
    if (numero.ok && !detalhe?.error) {
      displayPhoneNumber = texto(detalhe?.display_phone_number);
      verifiedName = texto(detalhe?.verified_name);
    }
  } catch {
    // Ver acima: o perfil é enfeite da tela, não prova da credencial.
  }

  return { ok: true, phoneNumberId, wabaId, displayPhoneNumber, verifiedName };
}
