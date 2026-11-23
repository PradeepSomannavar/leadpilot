/** THE INSTALLATION SNAPSHOT — what is already in place and what is missing. */
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { lerRetratoDaInstalacao } from "@/lib/instalacao/retrato";
import { provarSaldo } from "@/lib/instalacao/prova-de-credito";
import { loadCredential, CredentialUnavailableError } from "@/lib/ai/credentials";

export const dynamic = "force-dynamic";

/**
 * `listSelectableChannels` é a fonte única (já exclui arquivado) e LANÇA em
 * erro de banco de propósito:
 */
export async function contarCanaisDaOrg(orgId: string) {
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
  const snapshot = await lerRetratoDaInstalacao({
    supabase,
    orgId: org.orgId,
    contarCanais: () => contarCanaisDaOrg(org.orgId),
  });

  const wantsProof = req.nextUrl.searchParams.get("provar") === "1";
  if (!wantsProof) return ok(snapshot);

  // A partir daqui custa dinheiro: uma geração real de um token. Nunca sai de
  // graça num GET que a tela chama sozinha.
  const proofAuthz = await requireRole("admin", { resource: "system_instalacao_provar" });
  if (!proofAuthz.ok) return proofAuthz.response;

  const { origemDaChave: keySource, modeloCurado: curatedModel, provedor: provider, chaveEmVerificacao: keyUnderVerification } = snapshot.inteligencia;
  if (keySource === "nenhuma" || !curatedModel) {
    // "Ainda conferindo" e "não tem" pedem frases OPOSTAS: a primeira é esperar,
    // a segunda é cadastrar.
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

  // As DUAS origens são testáveis, e a da org precisa ser: quem cola a chave no
  // wizard é exatamente quem mais precisa saber se ela funciona — antes era o …
  let apiKey = "";
  const daOrg = snapshot.inteligencia.chaveDaOrg;
  if (daOrg) {
    try {
      apiKey = (await loadCredential(daOrg.id, org.orgId)).apiKey;
    } catch (err) {
      // ⚠️ "AINDA NÃO VALIDADA" NÃO É "NÃO DEU CERTO", e colapsar as duas manda a
      // pessoa desconfiar de uma chave que está certa.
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

  const r = await provarSaldo(provider, apiKey, curatedModel);
  return ok({ ...snapshot, prova: { feita: true, ...r } });
}

function environmentKeyName(provider: string): string {
  return (
    { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" }[
      provider
    ] ?? "__inexistente__"
  );
}
