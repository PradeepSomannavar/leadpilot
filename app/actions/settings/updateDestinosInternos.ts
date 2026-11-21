"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import type { RecusaDeEscritaDeAdmin } from "@/lib/auth/recusa-de-escrita-de-admin";
import {
  entradaDeDestinoValida,
  estadoDosDestinosInternos,
  gravarDestinosInternos,
} from "@/lib/automation/destinos-internos-autorizados";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

export type UpdateDestinosInternosResult =
  | { ok: true }
  | { ok: false; error: "invalid_input" | "write_failed"; invalidas?: readonly string[] }
  | RecusaDeEscritaDeAdmin;

/**
 * A lista de endereços internos que ESTA INSTALAÇÃO pode alcançar — decisão
 * 22-d, issue #1004.
 */
const entradaSchema = z.object({
  /** Uma entrada por linha, como a pessoa digita. Vírgula também separa. */
  destinos: z.string().max(10_000),
});

export async function updateDestinosInternos(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateDestinosInternosResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  const itens = parsed.data.destinos
    .split(/[\n,]/)
    .map((e) => e.trim())
    .filter((e) => e !== "");

  const invalidas = itens.filter((e) => !entradaDeDestinoValida(e));
  if (invalidas.length > 0) return { ok: false, error: "invalid_input", invalidas };

  // Duplicata não é erro de quem digita — é ruído. Tirar aqui mantém a lista
  // gravada igual à lista em vigor, que é o que a tela promete mostrar.
  const lista = [...new Set(itens)];

  const anterior = await estadoDosDestinosInternos();

  if (!(await gravarDestinosInternos(lista, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.internal_destinations_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: {
      de: anterior.lista,
      para: lista,
      // Sem isto, a primeira gravação de toda instalação parece uma troca
      // (".env" → "banco") sem dizer que o `.env` era quem mandava até ali.
      vinha_do_env: anterior.vemDoPiso,
    },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/destinos-internos");
  return { ok: true };
}
