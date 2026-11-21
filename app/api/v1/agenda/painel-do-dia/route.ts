/** GET /api/v1/agenda/painel-do-dia?dia=YYYY-MM-DD — o painel do dia, SÓ LEITURA. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { diaDeHojeNoFuso } from "@/lib/agenda/semana-semente";
import { lerPainelDoDia } from "@/lib/agenda/painel-do-dia";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

const consultaSchema = z.object({
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "The day is a date in the YYYY-MM-DD format." })
    .optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = consultaSchema.safeParse({
    dia: req.nextUrl.searchParams.get("dia") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  // O fuso da ORGANIZAÇÃO é a régua do dia. `fusoUtilizavel` nunca lança:
  const fuso = fusoUtilizavel(authz.org.timezone);
  const dia = parsed.data.dia ?? diaDeHojeNoFuso(new Date(), fuso);

  const supabase = await createClient();
  try {
    const painel = await lerPainelDoDia(supabase, authz.org.orgId, dia, fuso);
    return ok(painel, { requestId });
  } catch (erro) {
    return fail("internal_error", t("Couldn't read the day's dashboard right now."), 500, {
      details: { motivo: erro instanceof Error ? erro.message : String(erro) },
      requestId,
    });
  }
}
