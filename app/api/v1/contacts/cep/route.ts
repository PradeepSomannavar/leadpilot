import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createBrasilApiClient } from "@/lib/brasil-api/client";
import { formatarCep, normalizarCep, type CepConsultado } from "@/lib/contacts/endereco-por-cep";

import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** GET /api/v1/contacts/cep?cep=01310100 */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma ?? "pt-BR");

  const cep = normalizarCep(req.nextUrl.searchParams.get("cep"));
  if (!cep) {
    return fail("validation_failed", t("Postal code must have 8 digits."), 422, {
      details: { cep: [t("Postal code must have 8 digits.")] },
      requestId,
    });
  }

  try {
    const resultado = await createBrasilApiClient().lookupCep(cep);
    if (!resultado.ok) {
      if (resultado.code === "not_found") {
        return fail("cep_nao_encontrado", t("Postal code not found."), 404, { requestId });
      }
      if (resultado.code === "invalid_cep") {
        return fail("validation_failed", t("Postal code must have 8 digits."), 422, { requestId });
      }
      return fail(
        "upstream_unavailable",
        t("We couldn't look up the postal code right now. Fill in the address by hand."),
        502,
        { requestId },
      );
    }

    const endereco: CepConsultado = {
      cep: formatarCep(cep),
      street: resultado.data.street ?? null,
      district: resultado.data.neighborhood ?? null,
      city: resultado.data.city ?? null,
      state: resultado.data.state ?? null,
    };
    return ok(endereco, { requestId });
  } catch {
    return fail(
      "upstream_unavailable",
      t("We couldn't look up the postal code right now. Fill in the address by hand."),
      502,
      { requestId },
    );
  }
}
