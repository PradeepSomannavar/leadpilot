import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { desfazerSemInteresse, registrarSemInteresse } from "@/lib/lgpd/registrar-sem-interesse";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** "NOT INTERESTED" from the contact record (decision D3). */
export async function POST(_req: NextRequest, ctx: Context): Promise<Response> {
  // The effect guard stays INSIDE each handler: the `suporte-cobertura-de-efeitos` gate
  // reads the POST/DELETE body and cannot see through a shared function.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const result = await registrarSemInteresse(createAdminClient(), {
    // The organization comes from the session, never from the body (CLAUDE.md, anti-pattern 10).
    organizationId: authz.org.orgId,
    contactId: id,
    origem: "ficha",
    actor: { type: "user", id: authz.user.id },
    requestId,
  });
  if (result.gravado) {
    return ok(
      { gravado: true, negocios_fechados: result.negociosFechados, followups_encerrados: result.followupsEncerrados },
      { requestId },
    );
  }
  if (result.motivo === "nao_encontrado") return fail("not_found", t("Contact not found."), 404, { requestId });
  if (result.motivo === "anonimizado") {
    // The same refusal as the record's PATCH for an anonymized contact.
    return fail("lgpd_anonymization_irreversible", t("Anonymized contact — editing blocked (LGPD)."), 403, {
      requestId,
    });
  }
  if (result.motivo === "ja_recusado") {
    // Idempotent: the refusal already exists, and it remains authoritative. Its downstream
    // effects are closed again (the first closure may have failed).
    return ok(
      { gravado: false, negocios_fechados: result.negociosFechados, followups_encerrados: result.followupsEncerrados },
      { requestId },
    );
  }
  return fail("internal_error", t("Could not record that the contact is not interested."), 500, {
    requestId,
  });
}

export async function DELETE(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const result = await desfazerSemInteresse(createAdminClient(), {
    organizationId: authz.org.orgId,
    contactId: id,
    actor: { type: "user", id: authz.user.id },
    requestId,
  });
  if (result.desfeito || result.motivo === "sem_recusa") {
    return ok({ desfeito: result.desfeito }, { requestId });
  }
  if (result.motivo === "nao_encontrado") return fail("not_found", t("Contact not found."), 404, { requestId });
  return fail("internal_error", t("Could not undo the refusal."), 500, { requestId });
}
