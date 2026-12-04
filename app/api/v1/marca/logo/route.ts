import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { requireSupportWrite } from "@/lib/impersonate/support";
/** Brand logo — upload from the computer instead of pasting a URL. */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { PlatformAdminWriteDenied, requirePlatformAdminWrite } from "@/lib/auth/requirePlatformAdmin";
import { loadAuthUser, isMfaOutstanding } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { canWriteAsPlatformAdmin, roleAtLeast } from "@/lib/auth/types";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { invalidarMarcaDaInstalacao } from "@/lib/branding/instalacao";
import {
  BUCKET_DE_LOGOS,
  caminhoNovoDoLogo,
  PREFIXO_DA_INSTALACAO,
  prefixoDaOrganizacao,
  TAMANHO_MAXIMO_DO_LOGO,
  urlPublicaDoLogo,
  baseDoStorage,
} from "@/lib/branding/logo";
import { extensaoDe, farejarTipo, pareceSvg, podeApagar } from "@/lib/branding/logo-arquivo";
import { marcaDaOrganizacaoDeSettings } from "@/lib/branding/organizacao";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * ALLOWLIST first because the scope determines the PREFIX in
 * storage.
 */
const scopeSchema = z.enum(["instalacao", "organizacao"]);
type Scope = z.infer<typeof scopeSchema>;
const themeSchema = z.enum(["claro", "escuro"]).default("claro");
type LogoTheme = z.infer<typeof themeSchema>;
/** Which brand asset: the logo (per theme) or the tab icon (migration 0443). */
const assetSchema = z.enum(["logo", "icone"]).default("logo");
type BrandAsset = z.infer<typeof assetSchema>;
/** What is being replaced: the asset and, for logos, its theme. */
type AssetTarget = { readonly peca: BrandAsset; readonly tema: LogoTheme };
const logoField = ({ peca: asset, tema: theme }: AssetTarget) =>
  asset === "icone" ? "favicon_path" : theme === "escuro" ? "logo_dark_path" : "logo_path";

/** Reads `peca` and `tema` together and rejects the icon outside installation scope. */
function parseTarget(
  scope: Scope,
  asset: unknown,
  theme: unknown,
): { alvo: AssetTarget } | { mensagem: string } {
  const parsedAsset = assetSchema.safeParse(asset ?? undefined);
  if (!parsedAsset.success) return { mensagem: "Invalid 'peca' field." };
  const parsedTheme = themeSchema.safeParse(theme ?? undefined);
  if (!parsedTheme.success) return { mensagem: "Invalid 'tema' field." };
  if (parsedAsset.data === "icone" && scope !== "instalacao") {
    return { mensagem: "The tab icon belongs to the installation, not to an organization." };
  }
  return { alvo: { peca: parsedAsset.data, tema: parsedTheme.data } };
}

/** 10 logo changes per person every 5 min. */
const LIMIT_PER_USER = 10;
const WINDOW_SECONDS = 300;

type BrandingContext =
  | { readonly escopo: "instalacao"; readonly userId: string; readonly prefixo: string }
  | {
      readonly escopo: "organizacao";
      readonly userId: string;
      readonly orgId: string;
      readonly prefixo: string;
    };

type Denial = { readonly codigo: string; readonly mensagem: string; readonly status: number };

/**
 * The guard for each scope. Returns the context with the prefix ALREADY built
 * from a trusted source so no path below can build it from the request body.
 */
async function resolveContext(scope: Scope): Promise<{ ctx: BrandingContext } | { recusa: Denial }> {
  const user = await loadAuthUser();
  if (!user) {
    return { recusa: { codigo: "unauthenticated", mensagem: "Log in.", status: 401 } };
  }

  if (scope === "instalacao") {
    // `requirePlatformAdminEscrita` checks the active row, `full` scope, and session
    // MFA. It REDIRECTS anyone who is not a platform admin;
    try {
      await requirePlatformAdminWrite();
    } catch (err) {
      if (err instanceof PlatformAdminWriteDenied) {
        return { recusa: { codigo: err.code, mensagem: err.message, status: 403 } };
      }
      return {
        recusa: {
          codigo: "forbidden_role",
          mensagem: "Only installation administrators can change the system logo.",
          status: 403,
        },
      };
    }
    return { ctx: { escopo: scope, userId: user.id, prefixo: PREFIXO_DA_INSTALACAO } };
  }

  const activeContext = await apiActiveOrganization(user);
  if (!activeContext.ok) {
    return {
      recusa: {
        codigo: "org_suspended",
        mensagem: traduzir("This company's account is suspended.", user.idioma),
        status: 403,
      },
    };
  }
  const org = activeContext.org;
  if (!org) {
    return {
      recusa: { codigo: "forbidden_tenant", mensagem: "No active organization.", status: 403 },
    };
  }
  if (!canWriteAsPlatformAdmin(user) && !roleAtLeast(org.role, "admin")) {
    return {
      recusa: {
        codigo: "forbidden_role",
        mensagem: "Only company administrators can change its logo.",
        status: 403,
      },
    };
  }
  // Deliberately AFTER the role check, as in `updateMarcaDaOrganizacao.ts`:
  // callers who lack the role get `forbidden_role`, which describes their actual denial.
  if (await isMfaOutstanding()) {
    return {
      recusa: {
        codigo: "mfa_required",
        mensagem: "Confirm the second factor in this session to change the logo.",
        status: 403,
      },
    };
  }
  return {
    ctx: { escopo: scope, userId: user.id, orgId: org.orgId, prefixo: prefixoDaOrganizacao(org.orgId) },
  };
}

/** The CURRENTLY stored path, read from the DATABASE, never from the client. */
async function storedPath(ctx: BrandingContext, target: AssetTarget): Promise<string | null> {
  const field = logoField(target);
  const admin = createAdminClient();
  if (ctx.escopo === "instalacao") {
    const { data } = await admin.from("platform_branding").select(field).eq("id", 1).maybeSingle();
    return (data as Record<string, string | null> | null)?.[field] ?? null;
  }
  const { data } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", ctx.orgId)
    .maybeSingle();
  // `parseTarget` already rejected icons outside installation scope: this field is for a logo.
  if (field === "favicon_path") return null;
  return marcaDaOrganizacaoDeSettings(data?.settings ?? null)?.[field] ?? null;
}

/** Stores the pointer. `null` clears it. */
async function savePath(
  ctx: BrandingContext,
  filePath: string | null,
  target: AssetTarget,
): Promise<Denial | null> {
  const admin = createAdminClient();
  if (ctx.escopo === "instalacao") {
    const { error } = await admin
      .from("platform_branding")
      .upsert(
        { id: 1, [logoField(target)]: filePath, seeded_from_env: false },
        { onConflict: "id" },
      );
    if (error) {
      logger.error("[marca/logo] gravação da instalação falhou", {
        codigo: error.code,
        detalhe: error.message,
      });
      return { codigo: "internal_error", mensagem: "Error saving the logo.", status: 500 };
    }
    // The change appears on the next render without waiting for the memo's 30s TTL.
    invalidarMarcaDaInstalacao();
    return null;
  }

  const { data, error } = await admin.rpc("fn_definir_logo_por_tema_da_organizacao", {
    p_tema: target.tema,
    p_org: ctx.orgId,
    p_actor: ctx.userId,
    p_path: filePath,
  });
  if (error) {
    // The two codes the function raises deliberately. `42501` means a role denial —
    // reaching here means the membership snapshot used by the guard above was …
    if (error.code === "42501") {
      return {
        codigo: "forbidden_role",
        mensagem: "Only company administrators can change its logo.",
        status: 403,
      };
    }
    if (error.code === "22023") {
      logger.error("[marca/logo] caminho recusado pelo banco", { detalhe: error.message });
      return {
        codigo: "validation_failed",
        mensagem: "The logo path doesn't belong to this company.",
        status: 422,
      };
    }
    logger.error("[marca/logo] gravação da organização falhou", {
      codigo: error.code,
      detalhe: error.message,
    });
    return { codigo: "internal_error", mensagem: "Error saving the logo.", status: 500 };
  }
  // THE GUARD FROM ISSUE #144: `data` is the `row_count`. 0 means the
  // organization did not match the filter; without this line the UI would say "saved".
  if (data !== 1) {
    return { codigo: "internal_error", mensagem: "The logo wasn't saved.", status: 500 };
  }
  return null;
}

/** Deletes the previous file only if it is WITHIN the caller's prefix. */
async function deletePrevious(ctx: BrandingContext, previousPath: string | null): Promise<void> {
  if (!previousPath) return;
  if (!podeApagar(previousPath, ctx.prefixo)) {
    logger.error("[marca/logo] recusei apagar arquivo fora do escopo de quem pediu", {
      escopo: ctx.escopo,
      prefixo_esperado: ctx.prefixo,
      // The ENTIRE path, not just the prefix: without it, the log keeps the
      // message but drops what caused it — apparently complete yet impossible to diagnose …
      caminho_recusado: previousPath,
    });
    return;
  }
  const { error } = await createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([previousPath]);
  if (error) {
    logger.warn("[marca/logo] arquivo anterior ficou órfão", {
      detalhe: error.message,
      caminho: previousPath,
    });
  }
}

async function recordAudit(
  ctx: BrandingContext,
  req: NextRequest,
  requestId: string,
  action: "definido" | "removido",
  target: AssetTarget,
): Promise<void> {
  const ip = ipDoCliente(req.headers);
  const userAgent = req.headers.get("user-agent") ?? null;
  // FORMAT, never IDENTITY — same rule as `resolve.ts`. Omit the file path:
  // the audit trail is read by operators of the entire platform.
  const metadata = {
    fields_changed: [logoField(target)],
    logo_definido: action === "definido",
    tema: target.tema,
    peca: target.peca,
  };

  if (ctx.escopo === "instalacao") {
    await audit({
      action: "platform_branding.updated",
      actorUserId: ctx.userId,
      resourceType: "platform_branding",
      // `null`, NOT `"1"`: `api_audit_log.resource_id` is a `uuid`, and the
      // singleton's natural key would make the audit INSERT fail with 22P02 — …
      resourceId: null,
      requestId,
      ip,
      userAgent,
      actingAsPlatformAdmin: true,
      metadata,
    });
    return;
  }
  await audit({
    action: "org.branding_updated",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "organization",
    resourceId: ctx.orgId,
    requestId,
    ip,
    userAgent,
    metadata,
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // Read before the session (scope selects the context), so cap it before
  // anything else: 64 KB of headroom for the envelope above the logo limit.
  const body = await readSizeLimitedBody(req, TAMANHO_MAXIMO_DO_LOGO + 64 * 1024, {
    requestId,
    acimaDoTeto:
      "The logo needs to be up to 512 KB. A larger file goes entirely to the browser on every page.",
  });
  if (!body.ok) return body.response;
  const form = await body.corpo.formData().catch(() => null);
  const parsedScope = scopeSchema.safeParse(form?.get("escopo"));
  if (!parsedScope.success) {
    return fail("validation_failed", "Invalid 'scope' field.", 422, { requestId });
  }

  const parsedTarget = parseTarget(parsedScope.data, form?.get("peca"), form?.get("tema"));
  if ("mensagem" in parsedTarget) return fail("validation_failed", parsedTarget.mensagem, 422, { requestId });
  const target = parsedTarget.alvo;
  const resolvedContext = await resolveContext(parsedScope.data);
  if ("recusa" in resolvedContext) {
    return fail(resolvedContext.recusa.codigo, resolvedContext.recusa.mensagem, resolvedContext.recusa.status, { requestId });
  }
  const ctx = resolvedContext.ctx;

  const rateLimit = await checkRateLimit(
    `marca-logo:${ctx.userId}`,
    LIMIT_PER_USER,
    WINDOW_SECONDS,
  );
  if (!rateLimit.allowed) {
    return fail("rate_limited", "Too many logo changes in a row. Try again in a few minutes.", 429, {
      requestId,
      headers: { "Retry-After": String(WINDOW_SECONDS) },
    });
  }

  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", "'file' field (multipart) is required.", 422, { requestId });
  }
  if (file.size > TAMANHO_MAXIMO_DO_LOGO) {
    return fail(
      "payload_too_large",
      "The logo needs to be up to 512 KB. A larger file goes entirely to the browser on every page.",
      413,
      { requestId },
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (pareceSvg(bytes)) {
    return fail(
      "logo_svg_recusado",
      "SVG is not accepted as a logo: it can run code when opened directly from the image's address. Export the same file as PNG (transparent background) or JPG.",
      415,
      { requestId },
    );
  }

  const fileType = farejarTipo(bytes);
  if (!fileType) {
    return fail("unsupported_media_type", "The logo must be PNG or JPG.", 415, {
      requestId,
      // What the client CLAIMED to send goes here and nowhere in the decision:
      details: { content_type_declarado: file.type || null },
    });
  }

  const previousPath = await storedPath(ctx, target);
  const filePath = caminhoNovoDoLogo(ctx.prefixo, extensaoDe(fileType));

  const { error: uploadError } = await createAdminClient()
    .storage.from(BUCKET_DE_LOGOS)
    .upload(filePath, bytes, { contentType: fileType, upsert: false });
  if (uploadError) {
    logger.error("[marca/logo] upload falhou", { detalhe: uploadError.message, requestId });
    return fail("internal_error", "Error uploading the logo.", 500, { requestId });
  }

  const denial = await savePath(ctx, filePath, target);
  if (denial) {
    // The write failed AFTER the upload: the new file becomes orphaned, not
    // the old one.
    void createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([filePath]);
    return fail(denial.codigo, denial.mensagem, denial.status, { requestId });
  }

  await deletePrevious(ctx, previousPath);
  await recordAudit(ctx, req, requestId, "definido", target);

  return ok(
    { logo_path: filePath, logo_url: urlPublicaDoLogo(filePath, baseDoStorage()) },
    { requestId },
  );
}

/** Removes the logo at this layer so the product falls back to the layer below. */
export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const parsedScope = scopeSchema.safeParse(new URL(req.url).searchParams.get("escopo"));
  if (!parsedScope.success) {
    return fail("validation_failed", "Invalid 'escopo' parameter.", 422, { requestId });
  }

  const searchParams = new URL(req.url).searchParams;
  const parsedTarget = parseTarget(parsedScope.data, searchParams.get("peca"), searchParams.get("tema"));
  if ("mensagem" in parsedTarget) return fail("validation_failed", parsedTarget.mensagem, 422, { requestId });
  const target = parsedTarget.alvo;
  const resolvedContext = await resolveContext(parsedScope.data);
  if ("recusa" in resolvedContext) {
    return fail(resolvedContext.recusa.codigo, resolvedContext.recusa.mensagem, resolvedContext.recusa.status, { requestId });
  }
  const ctx = resolvedContext.ctx;

  const rateLimit = await checkRateLimit(
    `marca-logo:${ctx.userId}`,
    LIMIT_PER_USER,
    WINDOW_SECONDS,
  );
  if (!rateLimit.allowed) {
    return fail("rate_limited", "Too many logo changes in a row. Try again in a few minutes.", 429, {
      requestId,
      headers: { "Retry-After": String(WINDOW_SECONDS) },
    });
  }

  const previousPath = await storedPath(ctx, target);
  const denial = await savePath(ctx, null, target);
  if (denial) return fail(denial.codigo, denial.mensagem, denial.status, { requestId });

  await deletePrevious(ctx, previousPath);
  await recordAudit(ctx, req, requestId, "removido", target);

  return ok({ logo_path: null, logo_url: null }, { requestId });
}
