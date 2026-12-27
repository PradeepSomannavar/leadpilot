import { graphVersion } from "@/lib/graph-version";

import { graphBaseUrl } from "./graph-base";

export type CredentialValidation =
  | { ok: true; displayPhoneNumber: string | null; verifiedName: string | null; qualityRating: string | null }
  | { ok: false; motivo: string };

export async function validateMetaCredentials(input: {
  phoneNumberId: string;
  token: string;
  wabaId?: string;
  graphVersion?: string;
}): Promise<CredentialValidation> {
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
        motivo: body.error?.error_data?.details ?? body.error?.message ?? `http_${res.status}`,
      };
    }

    if (input.wabaId) {
      const belongs = await numberBelongsAWaba({
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        token: input.token,
        version,
      });
      if (!belongs.ok) return { ok: false, motivo: belongs.motivo };
    }

    return {
      ok: true,
      displayPhoneNumber: body.display_phone_number ?? null,
      verifiedName: body.verified_name ?? null,
      qualityRating: body.quality_rating ?? null,
    };
  } catch (err) {
    return { ok: false, motivo: `network unavailable: ${err instanceof Error ? err.message : "erro"}` };
  }
}

async function numberBelongsAWaba(input: {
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
