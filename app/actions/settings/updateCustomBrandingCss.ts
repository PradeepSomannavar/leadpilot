"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import { loadAuthUser } from "@/lib/auth/server";
import {
  CUSTOM_CSS_KEY,
  CUSTOM_DARK_CSS_KEY,
  invalidateInstallationCustomCss,
  validateCustomCss,
} from "@/lib/branding/css-personalizado";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { saveFromScreen } from "@/lib/installation/config";

export type UpdateCustomBrandingCssResult = { ok: true } | { ok: false; error: string };

/** Custom CSS has TWO stylesheets (#4463): light theme and dark theme. */
const EntradaCss = z.object({
  claro: z.string().max(16_384),
  escuro: z.string().max(16_384),
});

export async function updateCustomBrandingCss(
  input: unknown,
): Promise<UpdateCustomBrandingCssResult> {
  // Check permission BEFORE inspecting input: users who cannot write get the
  // rejection, never validator messages (which describe what it accepts).
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) {
    return {
      ok: false,
      error:
        writeCheck.error === "mfa_required"
          ? "Confirm two-step verification."
          : "This action requires full access to the installation.",
    };
  }
  const { user } = writeCheck.ctx;
  const currentUser = await loadAuthUser();
  if (currentUser?.support) {
    return { ok: false, error: "Leave administrative monitoring before changing the brand." };
  }

  const parsed = EntradaCss.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Enter CSS as text of up to 16 KB." };

  const entrada = parsed.data;
  const trimmedLight = entrada.claro.trim();
  const trimmedDark = entrada.escuro.trim();
  const lightValidation = validateCustomCss(trimmedLight, "claro");
  if (lightValidation.erro) return { ok: false, error: lightValidation.erro };
  const darkValidation = validateCustomCss(trimmedDark, "escuro");
  if (darkValidation.erro) return { ok: false, error: darkValidation.erro };

  const lightWrite = await saveFromScreen(CUSTOM_CSS_KEY, trimmedLight, {
    ehSegredo: false,
    ator: user.id,
  });
  if (!lightWrite.ok) {
    return { ok: false, error: "We couldn't save the CSS to the installation database." };
  }
  const darkWrite = await saveFromScreen(CUSTOM_DARK_CSS_KEY, trimmedDark, {
    ehSegredo: false,
    ator: user.id,
  });
  // The light stylesheet has already been saved: invalidate on this exit too,
  // or the old stylesheet would stay memoized for 30 seconds while the new dark one loads.
  invalidateInstallationCustomCss();
  if (!darkWrite.ok) {
    return { ok: false, error: "We couldn't save the CSS to the installation database." };
  }

  const hdrs = await headers();
  await audit({
    action: "platform_branding.updated",
    actorUserId: user.id,
    resourceType: "platform_branding",
    resourceId: null,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
    actingAsPlatformAdmin: true,
    metadata: {
      fields_changed: ["custom_css", "custom_css_dark"],
      css_bytes: new TextEncoder().encode(trimmedLight).byteLength,
      css_rules: lightValidation.regras,
      css_declarations: lightValidation.declaracoes,
      css_dark_bytes: new TextEncoder().encode(trimmedDark).byteLength,
      css_dark_rules: darkValidation.regras,
      css_dark_declarations: darkValidation.declaracoes,
    },
  });

  return { ok: true };
}
