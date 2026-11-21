/** Valida uma credencial do canal oficial ANTES de gravá-la. */
import { graphVersion } from "@/lib/graph-version";

import { graphBaseUrl } from "./graph-base";

export type ValidacaoCredencial =
  | { ok: true; displayPhoneNumber: string | null; verifiedName: string | null; qualityRating: string | null }
  | { ok: false; motivo: string };

export async function validateMetaCredentials(input: {
  phoneNumberId: string;
  token: string;
  /**
   * Quando informado, a validação também pergunta se o número PERTENCE a esta WABA
   * (issue #850, fatia F1).
   */
  wabaId?: string;
  graphVersion?: string;
}): Promise<ValidacaoCredencial> {
  const version = input.graphVersion ?? graphVersion();
  try {
    const res = await fetch(
      `${graphBaseUrl(version)}/${input.phoneNumberId}` +
        `?fields=display_phone_number,verified_name,quality_rating`,
      { headers: { Authorization: `Bearer ${input.token}` } },
    );
    const body = (await res.json().catch(() => ({}))) as {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { message?: string; error_data?: { details?: string } };
    };

    if (!res.ok || body.error) {
      return {
        ok: false,
        // O `details` é o que distingue token vencido de número errado de permissão
        // faltando. Sem ele o operador só sabe que "não deu".
        motivo: body.error?.error_data?.details ?? body.error?.message ?? `http_${res.status}`,
      };
    }

    // A checagem acima só pergunta se o NÚMERO responde à credencial.
    if (input.wabaId) {
      const pertence = await numeroPertenceAWaba({
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        token: input.token,
        version,
      });
      if (!pertence.ok) return { ok: false, motivo: pertence.motivo };
    }

    return {
      ok: true,
      displayPhoneNumber: body.display_phone_number ?? null,
      verifiedName: body.verified_name ?? null,
      qualityRating: body.quality_rating ?? null,
    };
  } catch (err) {
    // Rede caída não é credencial ruim — o motivo precisa dizer isso, senão o
    // operador troca um token que estava certo.
    return { ok: false, motivo: `network unavailable: ${err instanceof Error ? err.message : "erro"}` };
  }
}

/** Este número está na lista de números DESTA WABA? */
async function numeroPertenceAWaba(input: {
  wabaId: string;
  phoneNumberId: string;
  token: string;
  version: string;
}): Promise<{ ok: true } | { ok: false; motivo: string }> {
  try {
    const res = await fetch(
      `${graphBaseUrl(input.version)}/${input.wabaId}/phone_numbers?fields=id&limit=200`,
      { headers: { Authorization: `Bearer ${input.token}` } },
    );
    const body = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      error?: { message?: string; error_data?: { details?: string } };
    };

    if (!res.ok || body.error) {
      return {
        ok: false,
        motivo:
          body.error?.error_data?.details ?? body.error?.message ?? `Meta responded http_${res.status} when listing the WABA's numbers`,
      };
    }

    const ids = (body.data ?? []).map((n) => n.id).filter((id): id is string => Boolean(id));
    if (ids.length === 0) {
      return {
        ok: false,
        motivo: `the WABA ${input.wabaId} didn't return any number — check in Meta's dashboard that the credential has access to this account`,
      };
    }
    if (!ids.includes(input.phoneNumberId)) {
      return {
        ok: false,
        motivo: `the number ${input.phoneNumberId} doesn't belong to the WABA ${input.wabaId} — check in Meta's dashboard which account the number is linked to`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, motivo: `network unavailable: ${err instanceof Error ? err.message : "erro"}` };
  }
}
