"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  carregarComportamentoDaInstalacao,
  gravarComportamentoDaInstalacao,
} from "@/lib/instalacao/comportamento-servidor";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

export type UpdateComportamentoResult = { ok: true } | { ok: false; error: string };

/**
 * Changes HOW this installation behaves: AI budget, channel webhook
 * signature, payment disclosure, and promise checking (issue #1034).
 */
const entradaSchema = z.object({
  orcamento_de_ia: z.enum(["on", "avisar", "off"]),
  exigir_assinatura_no_webhook: z.boolean(),
  divulgacao_de_pagamento: z.enum(["inject", "veto"]),
  promessa_semantica: z.boolean(),
});

export async function updateComportamento(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateComportamentoResult> {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  // Include the PREVIOUS value in the audit trail. Without it, the entry answers
  // "who changed it" but not "what changed", and identical consecutive saves become …
  const previous = await carregarComportamentoDaInstalacao();

  if (!(await gravarComportamentoDaInstalacao(parsed.data, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.comportamento_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: { de: previous, para: parsed.data },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/sistema");
  return { ok: true };
}
