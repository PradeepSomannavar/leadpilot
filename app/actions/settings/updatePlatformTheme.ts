"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import { loadAuthUser } from "@/lib/auth/server";
import {
  PLATFORM_THEME_KEY,
  checkPlatformTheme,
  invalidatePlatformTheme,
} from "@/lib/extensions/tema-da-plataforma";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { saveFromScreen, revertToEnvironment } from "@/lib/installation/config";

export type UpdatePlatformThemeResult = { ok: true } | { ok: false; error: string };

/** Saves (or deletes) the PLATFORM THEME (#3790). */
export async function updatePlatformTheme(input: unknown): Promise<UpdatePlatformThemeResult> {
  // Check permission BEFORE inspecting input: users who cannot write get the
  // rejection, never validator messages.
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

  // `null` is a valid choice ("None") and DELETES the row; therefore `undefined`
  // does NOT become "None":
  const parsed = z.union([z.string().min(1).max(200), z.null()]).safeParse(input);
  if (!parsed.success)
    return { ok: false, error: "Choose a theme from the list of installed extensions." };
  const selected = parsed.data;

  let palette: string | null = null;
  if (selected !== null) {
    const check = await checkPlatformTheme(selected);
    if (!check.ok) {
      if (check.motivo === "banco_indisponivel") {
        return { ok: false, error: "We couldn't check the extension right now. Try again." };
      }
      return {
        ok: false,
        error:
          check.motivo === "nao_instalada"
            ? "That extension is no longer installed in this installation."
            : "The chosen extension doesn't offer a valid theme.",
      };
    }
    palette = check.tema.palette;
  }

  const result =
    selected === null
      ? await revertToEnvironment(PLATFORM_THEME_KEY)
      : await saveFromScreen(PLATFORM_THEME_KEY, selected, {
          ehSegredo: false,
          ator: user.id,
        });
  if (!result.ok) {
    return { ok: false, error: "We couldn't save the theme to the installation database." };
  }

  invalidatePlatformTheme();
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
      fields_changed: ["platform_theme"],
      // The operation saves the INSTALLATION ID; the palette is what a person
      // can verify on screen afterward. Neither is customer data.
      platform_theme: selected === null ? "nenhum" : selected,
      platform_theme_palette: palette,
    },
  });

  return { ok: true };
}
