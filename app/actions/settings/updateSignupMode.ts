"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  SIGNUP_MODES,
  saveSignupMode,
  signupMode,
  type SignupMode,
} from "@/lib/auth/politica-de-cadastro";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";

export type UpdateSignupModeResult = { ok: true } | { ok: false; error: string };

/** Closes (or reopens) sign-up for this INSTALLATION. */
const entradaSchema = z.object({
  signup_mode: z.enum(SIGNUP_MODES as unknown as [SignupMode, ...SignupMode[]]),
});

export async function updateSignupMode(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateSignupModeResult> {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  // Include the PREVIOUS value in the audit trail. Without it, the entry answers
  // "who changed it" but not "what changed", and identical consecutive saves become …
  const previous = await signupMode();

  if (!(await saveSignupMode(parsed.data.signup_mode, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.signup_mode_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: { de: previous, para: parsed.data.signup_mode },
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/cadastro");
  return { ok: true };
}
