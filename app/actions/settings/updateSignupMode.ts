"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  MODOS_DE_CADASTRO,
  gravarModoDeCadastro,
  modoDeCadastro,
  type ModoDeCadastro,
} from "@/lib/auth/politica-de-cadastro";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

export type UpdateSignupModeResult = { ok: true } | { ok: false; error: string };

/** Closes (or reopens) sign-up for this INSTALLATION. */
const entradaSchema = z.object({
  signup_mode: z.enum(MODOS_DE_CADASTRO as unknown as [ModoDeCadastro, ...ModoDeCadastro[]]),
});

export async function updateSignupMode(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateSignupModeResult> {
  const writeCheck = await escritaDeAdminOuRecusa();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  // Include the PREVIOUS value in the audit trail. Without it, the entry answers
  // "who changed it" but not "what changed", and identical consecutive saves become …
  const previous = await modoDeCadastro();

  if (!(await gravarModoDeCadastro(parsed.data.signup_mode, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.signup_mode_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: { de: previous, para: parsed.data.signup_mode },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/cadastro");
  return { ok: true };
}
