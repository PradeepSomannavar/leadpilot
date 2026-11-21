"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  carregarComportamentoDaInstalacao,
  gravarComportamentoDaInstalacao,
} from "@/lib/instalacao/comportamento-servidor";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

export type UpdateComportamentoResult = { ok: true } | { ok: false; error: string };

/**
 * Muda COMO esta instalação se comporta: orçamento de IA, assinatura do webhook
 * do canal, divulgação de pagamento e conferência de promessa (issue #1034).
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
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  // O valor ANTERIOR entra na trilha. Sem ele a linha responde "quem mexeu" mas
  // não "o que mudou", e uma sequência de salvamentos idênticos fica …
  const anterior = await carregarComportamentoDaInstalacao();

  if (!(await gravarComportamentoDaInstalacao(parsed.data, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.comportamento_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: { de: anterior, para: parsed.data },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/sistema");
  return { ok: true };
}
