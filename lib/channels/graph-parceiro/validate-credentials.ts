import { graphPartnerRootUrl } from "./credentials";

export type GraphPartnerValidation =
  | {
      ok: true;
      phoneNumberId: string;
      wabaId: string;
      displayPhoneNumber: string | null;
      verifiedName: string | null;
    }
  | { ok: false; motivo: string };

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function validateGraphPartnerCredentials(input: {
  token: string;
  rootUrl?: string;
}): Promise<GraphPartnerValidation> {
  const token = input.token.trim();
  if (!token) return { ok: false, motivo: "Enter the Datafy token." };

  const root = (input.rootUrl?.trim() || graphPartnerRootUrl()).replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${token}` };

  let me: Response;
  try {
    me = await fetch(`${root}/me`, { headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { ok: false, motivo: "Couldn't reach Datafy. Try again." };
  }

  if (me.status === 401 || me.status === 403) {
    return { ok: false, motivo: "Token refused by Datafy." };
  }
  if (!me.ok) return { ok: false, motivo: `O Datafy respondeu ${me.status}.` };

  const body = (await me.json().catch(() => null)) as Record<string, unknown> | null;
  const phoneNumberId = text(body?.phone_number_id);
  const wabaId = text(body?.waba_id);
  if (!phoneNumberId || !wabaId) {
    return { ok: false, motivo: "The token didn't return the number or the account (WABA)." };
  }

  let displayPhoneNumber: string | null = null;
  let verifiedName: string | null = null;
  try {
    const number = await fetch(
      `${root}/v1/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    const detail = (await number.json().catch(() => null)) as Record<string, unknown> | null;
    if (number.ok && !detail?.error) {
      displayPhoneNumber = text(detail?.display_phone_number);
      verifiedName = text(detail?.verified_name);
    }
  } catch {
  }

  return { ok: true, phoneNumberId, wabaId, displayPhoneNumber, verifiedName };
}
