"use server";

/** ASK FOR THE AI KEY WHERE IT IS MISSING. */
import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/admin";
import { guardarCredencial, MENSAGEM_ASSINATURA_SO_PELO_LOGIN } from "@/lib/ai/credenciais/guardar";
import { definirPadraoDeIaDaOrganizacao } from "@/lib/ai/pontos/padrao-da-organizacao";
import { IDS_DE_PROVEDOR } from "@/lib/ai/pontos/provedores";
import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";
import { requireOnboardingCtx, OnboardingError } from "./_shared";

export type ResultadoDaChave =
  | {
      ok: true;
      final: string;
      /**
       * The pair now in effect for the company. `null` if it could not be
       * saved — the key is still saved, and `aviso` tells the screen what …
       */
      padrao: { provider: string; modelo: string } | null;
      /** Why the company default did NOT change, if it stayed the same. */
      aviso?: "sem_modelo_no_catalogo" | "nao_gravou";
    }
  | { ok: false; erro: string };

export async function salvarChaveDaIa(formData: FormData): Promise<ResultadoDaChave> {
  let ctx;
  try {
    ctx = await requireOnboardingCtx();
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, erro: "Your session expired. Sign in again." };
    throw err;
  }

  // Saving a provider key is an admin action, as on the REST route. The
  // owner does onboarding, but the role is checked rather than assumed.
  if (ctx.role !== "admin") {
    return { ok: false, erro: "Only an administrator can register the artificial intelligence key." };
  }

  const provider = String(formData.get("provider") ?? "");
  if (!(IDS_DE_PROVEDOR as readonly string[]).includes(provider)) {
    return { ok: false, erro: "Choose which artificial intelligence service you signed up for." };
  }

  // The value saved below also becomes the COMPANY default: the ChatGPT subscription
  // cannot be added here when the `login_codex` module is off.
  if (await provedorDesligadoNaInstalacao(createAdminClient(), provider)) {
    return { ok: false, erro: MENSAGEM_PROVEDOR_DESLIGADO };
  }

  const apiKey = String(formData.get("api_key") ?? "").trim();
  if (apiKey.length < 8) {
    return { ok: false, erro: "This key looks incomplete. Paste the entire key, from beginning to end." };
  }

  // One client for both writes. Both use the service role (the `organizations`
  // write policy is `orgs_write_platform_admin`, and the credential is …
  const admin = createAdminClient();

  const r = await guardarCredencial({
    admin,
    orgId: ctx.orgId,
    userId: ctx.userId,
    provider: provider as (typeof IDS_DE_PROVEDOR)[number],
    // The name lets people recognize the key later on the credentials
    // screen — it is not an identifier.
    label: "Onboarding key",
    apiKey,
  });

  if (!r.ok) {
    if (r.motivo === "label_em_uso") {
      return {
        ok: false,
        erro: "A key with that name is already registered. See it under AI › Credentials.",
      };
    }
    if (r.motivo === "assinatura_so_pelo_login") return { ok: false, erro: MENSAGEM_ASSINATURA_SO_PELO_LOGIN };
    return { ok: false, erro: "We couldn't save the key right now. Try again." };
  }

  // The key is saved. The provider choice applies to the entire company,
  // and this is where it is saved: HERE, in the step where it was chosen.
  const defaultResult = await definirPadraoDeIaDaOrganizacao({
    admin,
    orgId: ctx.orgId,
    actorUserId: ctx.userId,
    provider,
  });

  // The step reads the installation snapshot on the server. Without invalidation,
  // it would still say the key that was just added is missing — and would continue …
  revalidatePath("/onboarding", "layout");

  // Saving the key is the primary outcome and must not become an error because
  // of the company default:
  if (defaultResult.ok) {
    return { ok: true, final: r.last4, padrao: { provider: defaultResult.provider, modelo: defaultResult.modelo } };
  }
  return {
    ok: true,
    final: r.last4,
    padrao: null,
    aviso: defaultResult.motivo === "sem_modelo_no_catalogo" ? "sem_modelo_no_catalogo" : "nao_gravou",
  };
}
