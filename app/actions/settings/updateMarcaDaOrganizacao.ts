"use server";

import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { normalizarHex } from "@/lib/branding/rampa";
import {
  marcaDaOrganizacaoSchema,
  type MarcaDaOrganizacaoInput,
} from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateMarcaDaOrganizacaoResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "nao_gravou"
        | "db_error";
      details?: unknown;
    };

/** Troca o nome e a cor que a ORGANIZAÇÃO mostra dentro do produto. */
export async function updateMarcaDaOrganizacao(
  input: MarcaDaOrganizacaoInput,
): Promise<UpdateMarcaDaOrganizacaoResult> {
  const parsed = marcaDaOrganizacaoSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  // DEPOIS do papel, de propósito: quem nem tem o papel recebe `forbidden_role`,
  // que é a verdade sobre ele.
  if (await mfaEmDivida()) {
    return { ok: false, error: "mfa_required" };
  }

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = ipDoCliente(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Os campos vazios significam "volte ao que vem da instalação", e é `null`
  // que a função entende como apagar a chave `branding` — gravar `{}` deixaria um …
  const limpar =
    parsed.data.app_name === null &&
    parsed.data.accent_hex === null &&
    parsed.data.accent_dark_hex === null &&
    parsed.data.email_from_name === null &&
    parsed.data.email_reply_to === null;
  const marca = limpar
    ? null
    : {
        app_name: parsed.data.app_name,
        // Normaliza porque a função valida com `^#[0-9a-f]{6}$`:
        accent_hex:
          parsed.data.accent_hex === null ? null : normalizarHex(parsed.data.accent_hex),
        // O par da cor (#2482): mesma normalização, mesma regex da função SQL.
        accent_dark_hex:
          parsed.data.accent_dark_hex === null
            ? null
            : normalizarHex(parsed.data.accent_dark_hex),
        // O remetente da automação (#3287, fatia 1). Texto livre: a função SQL
        // não os valida (só `accent_hex`), então quem garantiu a forma foi o …
        email_from_name: parsed.data.email_from_name,
        email_reply_to: parsed.data.email_reply_to,
        updated_by: authUser.id,
        updated_at: new Date().toISOString(),
      };

  // HEX CRU, não envelope. Quem monta o envelope versionado é `camadaDaOrganizacao`
  // (lib/branding/resolve.ts), exatamente como `camadaDaInstalacao` faz com …
  const { data, error } = await createAdminClient().rpc(
    "fn_definir_marca_da_organizacao",
    { p_org: activeOrg.orgId, p_actor: authUser.id, p_marca: marca },
  );

  if (error) {
    // Os dois códigos que a função levanta de propósito. `42501` é papel — e
    // chegar aqui significa que o snapshot de membership do gate de cima estava …
    if (error.code === "42501") return { ok: false, error: "forbidden_role" };
    if (error.code === "22023") {
      return { ok: false, error: "validation_failed", details: error.message };
    }
    return { ok: false, error: "db_error", details: error.message };
  }

  // A CATRACA DA ISSUE #144, no caminho quente. `data` é o `row_count` do UPDATE:
  if (data !== 1) return { ok: false, error: "nao_gravou" };

  await audit({
    action: "org.branding_updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "organization",
    // O uuid da ORGANIZAÇÃO, e não `null`. O `null` que `updateBranding.ts` usa
    // nesta posição existe porque aquele singleton tem id `1` numa coluna `uuid` …
    resourceId: activeOrg.orgId,
    requestId,
    ip,
    userAgent,
    metadata: {
      // FORMA, nunca IDENTIDADE: nenhum hex e nenhum nome de empresa entram na
      // trilha.
      fields_changed: Object.keys(parsed.data),
      accent_definido: parsed.data.accent_hex !== null,
      nome_definido: parsed.data.app_name !== null,
      // Forma, nunca identidade: o endereço de resposta NÃO entra na trilha —
      // só o fato de a organização ter definido um remetente (#3287).
      remetente_da_automacao_definido:
        parsed.data.email_from_name !== null || parsed.data.email_reply_to !== null,
    },
  });

  // `/app` como LAYOUT, e não a página da tela. O bloco de CSS da marca e o nome
  // no menu são emitidos pelo layout de `/app`:
  revalidatePath("/app", "layout");
  return { ok: true };
}
