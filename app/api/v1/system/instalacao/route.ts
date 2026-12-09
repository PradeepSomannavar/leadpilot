/** THE INSTALLATION SNAPSHOT — what is already in place and what is missing. */
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { readInstallationSnapshot } from "@/lib/installation/retrato";
import { verifyCredit } from "@/lib/installation/prova-de-credito";
import { loadCredential, CredentialUnavailableError } from "@/lib/ai/credentials";

export const dynamic = "force-dynamic";

/**
 * `listSelectableChannels` is the single source (it already excludes archived) and it THROWS on
 * a database error on purpose:
 */
export async function countOrganizationChannels(orgId: string) {
  try {
    const channels = await listSelectableChannels(createAdminClient(), orgId);
    return {
      total: channels.length,
      conectados: channels.filter((c) => c.status === "WORKING").length,
    };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const authz = await requireRole("manager", { resource: "system_instalacao" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const supabase = await createClient();
  const snapshot = await readInstallationSnapshot({
    supabase,
    orgId: org.orgId,
    contarCanais: () => countOrganizationChannels(org.orgId),
  });

  const wantsProof = req.nextUrl.searchParams.get("provar") === "1";
  if (!wantsProof) return ok(snapshot);

  // From here on it costs money: a real token generation. It never goes out for
  // free in a GET that the screen calls on its own.
  const proofAuthz = await requireRole("admin", { resource: "system_instalacao_provar" });
  if (!proofAuthz.ok) return proofAuthz.response;

  const { origemDaChave: keySource, modeloCurado: curatedModel, provedor: provider, chaveEmVerificacao: keyUnderVerification } = snapshot.inteligencia;
  if (keySource === "nenhuma" || !curatedModel) {
  // "Still checking" and "there is none" call for OPPOSITE sentences: the first is to wait,
  // the second is to register.
    const stillChecking = keySource === "nenhuma" && keyUnderVerification;
    return ok({
      ...snapshot,
      prova: {
        feita: false,
        ...(stillChecking ? { aindaVerificando: true } : {}),
        motivo: stillChecking
          ? "The key was just added and is still being checked."
          : keySource === "nenhuma"
            ? "There's no key to test."
            : "There's no model from this AI company on this installation yet.",
      },
    });
  }

  // BOTH origins are testable, and the org's must be: whoever pastes the key into the
  // wizard is exactly whoever most needs to know whether it works — before it was the …
  let apiKey = "";
  const daOrg = snapshot.inteligencia.chaveDaOrg;
  if (daOrg) {
    try {
      apiKey = (await loadCredential(daOrg.id, org.orgId)).apiKey;
    } catch (err) {
  // ⚠️ "NOT VALIDATED YET" IS NOT "IT DID NOT WORK", and collapsing the two makes the
  // person distrust a key that is correct.
      const reason = err instanceof CredentialUnavailableError ? err.reason : "erro";
      return ok({
        ...snapshot,
        prova:
          reason === "not_validated"
            ? { feita: false, aindaVerificando: true, motivo: "The key was just added and is still being checked." }
            : { feita: false, motivo: "Couldn't open the saved key to test it." },
      });
    }
  } else {
    apiKey = process.env[environmentKeyName(provider)] ?? "";
  }

  if (!apiKey) {
    return ok({
      ...snapshot,
      prova: { feita: false, motivo: "There's no key to test." },
    });
  }

  const r = await verifyCredit(provider, apiKey, curatedModel);
  return ok({ ...snapshot, prova: { feita: true, ...r } });
}

function environmentKeyName(provider: string): string {
  return (
    { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" }[
      provider
    ] ?? "__inexistente__"
  );
}
