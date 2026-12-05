/** BILL IN BATCH the appointments that were left without a tab. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { itemPercentage } from "@/lib/financeiro/comissao-do-item";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Batch ceiling. Above that the request times out before finishing. */
const BATCH_CEILING = 50;

const bodySchema = z.object({
  appointment_ids: z.array(z.string().uuid()).min(1).max(BATCH_CEILING),
  payment_method_id: z.string().uuid(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const org = authz.org.orgId;

  const { data: appointments, error } = await supabase
    .from("calendar_appointments")
    .select(
      "id, title, contact_id, event_type_id, owner_user_id, status, calendar_event_types(name, default_price_cents)",
    )
    .in("id", parsed.data.appointment_ids)
    .in("status", ["confirmed", "completed"]);

  if (error) return fail("internal_error", error.message, 500, { requestId });

  let billed = 0;
  const skipped: Record<string, number> = {};
  const skip = (motivo: string) => {
    skipped[motivo] = (skipped[motivo] ?? 0) + 1;
  };
  const numbers: number[] = [];

  // THE CURRENCY COMES FROM THE ORGANIZATION, read ONCE for the whole batch — every row
  // is born in the same unit the organization declared.
  const currency = await organizationCurrency(supabase, org);

  for (const ag of appointments ?? []) {
    const eventType = Array.isArray(ag.calendar_event_types)
      ? ag.calendar_event_types[0]
      : ag.calendar_event_types;
    const price = eventType?.default_price_cents ?? null;

    if (price === null) {
      // The type doesn't say how much it costs. Inventing a number here is the worst possible
      // outcome: nobody checks what has already been charged.
      skip("sem_preco");
      continue;
    }

    // 1. the tab. The unique index from 0243 guarantees one per appointment even with
    // two simultaneous batches; here the conflict becomes "already billed", not an error.
    const { data: number } = await supabase.rpc("fn_proximo_numero_de_comanda", { p_org: org });
    const { data: tab, error: tabError } = await supabase
      .from("sales")
      .insert({
        organization_id: org,
        number: number as number,
        contact_id: ag.contact_id,
        appointment_id: ag.id,
        attendant_user_id: authz.user.id,
        created_by_user_id: authz.user.id,
        currency: currency,
      })
      .select("id, number")
      .single();

    if (tabError) {
      if (tabError.code === "23505") skip("ja_faturado");
      else {
        skip("erro_ao_abrir");
        logger.error("[faturar-lote] abrir comanda falhou", {
          appointment_id: ag.id,
          error: tabError.message,
          requestId,
        });
      }
      continue;
    }

    // 2. the item, with the catalog price and the frozen description. Attendant and
    // percentage go in here:
    const { error: itemError } = await supabase.from("sale_items").insert({
      organization_id: org,
      sale_id: tab.id,
      event_type_id: ag.event_type_id,
      description: eventType?.name ?? ag.title,
      quantity: 1,
      unit_price_cents: price,
      total_cents: price,
      attendant_user_id: ag.owner_user_id,
      commission_percent: await itemPercentage(supabase, org, {
        attendantUserId: ag.owner_user_id,
        eventTypeId: ag.event_type_id,
      }),
    });

    if (itemError) {
      // The tab stays OPEN, and that's the right outcome: it shows up in the counter
      // list for someone to finish by hand.
      skip("erro_no_item");
      logger.error("[faturar-lote] item falhou", {
        sale_id: tab.id,
        error: itemError.message,
        requestId,
      });
      continue;
    }

    // 3. the closing — the six things in one transaction, in the database.
    const { error: finalError } = await supabase.rpc("fn_finalizar_comanda", {
      p_org: org,
      p_sale: tab.id,
      p_payment_method: parsed.data.payment_method_id,
      p_loyalty_points: 0,
    });

    if (finalError) {
      skip(
        finalError.message.includes("forma_sem_conta")
          ? "forma_sem_conta"
          : finalError.message.includes("forma_de_pagamento_invalida")
            ? "forma_invalida"
            : "erro_ao_finalizar",
      );
      logger.error("[faturar-lote] finalizar falhou", {
        sale_id: tab.id,
        error: finalError.message,
        requestId,
      });
      continue;
    }

    billed += 1;
    numbers.push(tab.number as number);
  }

  if (billed > 0) {
    await audit({
      action: "comanda.faturada_em_lote",
      resourceType: "sale",
      requestId,
      metadata: {
        faturados: billed,
        pulados: skipped,
        numeros: numbers,
        payment_method_id: parsed.data.payment_method_id,
      },
    });
  }

  return ok({ faturados: billed, pulados: skipped, numeros: numbers }, { requestId });
}
