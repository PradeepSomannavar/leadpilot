/** O RETRATO DA INSTALAÇÃO — o que já veio pronto e o que falta. */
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
    const lista = await listSelectableChannels(createAdminClient(), orgId);
    return {
      total: lista.length,
      conectados: lista.filter((c) => c.status === "WORKING").length,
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
  const retrato = await lerRetratoDaInstalacao({
    supabase,
    orgId: org.orgId,
    contarCanais: () => contarCanaisDaOrg(org.orgId),
  });

  const querProvar = req.nextUrl.searchParams.get("provar") === "1";
  if (!querProvar) return ok(retrato);

  // A partir daqui custa dinheiro: uma geração real de um token. Nunca sai de
  // graça num GET que a tela chama sozinha.
  const authzProva = await requireRole("admin", { resource: "system_instalacao_provar" });
  if (!authzProva.ok) return authzProva.response;

  const { origemDaChave, modeloCurado, provedor, chaveEmVerificacao } = retrato.inteligencia;
  if (origemDaChave === "nenhuma" || !modeloCurado) {
    // "Ainda conferindo" e "não tem" pedem frases OPOSTAS: a primeira é esperar,
    // a segunda é cadastrar.
    const aindaVerificando = origemDaChave === "nenhuma" && chaveEmVerificacao;
    return ok({
      ...retrato,
      prova: {
        feita: false,
        ...(aindaVerificando ? { aindaVerificando: true } : {}),
        motivo: aindaVerificando
          ? "The key was just added and is still being checked."
          : origemDaChave === "nenhuma"
            ? "There's no key to test."
            : "There's no model from this AI company on this installation yet.",
      },
    });
  }

  // As DUAS origens são testáveis, e a da org precisa ser: quem cola a chave no
  // wizard é exatamente quem mais precisa saber se ela funciona — antes era o …
  let apiKey = "";
  const daOrg = retrato.inteligencia.chaveDaOrg;
  if (daOrg) {
    try {
      apiKey = (await loadCredential(daOrg.id, org.orgId)).apiKey;
    } catch (err) {
      // ⚠️ "AINDA NÃO VALIDADA" NÃO É "NÃO DEU CERTO", e colapsar as duas manda a
      // pessoa desconfiar de uma chave que está certa.
      const reason = err instanceof CredentialUnavailableError ? err.reason : "erro";
      return ok({
        ...retrato,
        prova:
          reason === "not_validated"
            ? { feita: false, aindaVerificando: true, motivo: "The key was just added and is still being checked." }
            : { feita: false, motivo: "Couldn't open the saved key to test it." },
      });
    }
  } else {
    apiKey = process.env[chaveDoAmbiente(provedor)] ?? "";
  }

  if (!apiKey) {
    return ok({
      ...retrato,
      prova: { feita: false, motivo: "There's no key to test." },
    });
  }

  const r = await provarSaldo(provedor, apiKey, modeloCurado);
  return ok({ ...retrato, prova: { feita: true, ...r } });
}

function chaveDoAmbiente(provider: string): string {
  return (
    { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" }[
      provider
    ] ?? "__inexistente__"
  );
}
