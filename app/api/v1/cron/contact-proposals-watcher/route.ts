/** Cron — closes the proposals nobody decided (spec 17 §4b). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { vencePropostasDeDado } from "@/lib/contacts/proposta-de-dado";
import { vencePropostasDeCampo } from "@/lib/leads/proposta-de-campos-por-documento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap per invocation — the next pass picks up the rest. */
const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  // Only those WITH an expired proposal. Sweeping every organization every hour to
  // find nothing is cost with no information.
  const { data: rows, error } = await admin
    .from("contact_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", agora.toISOString());

  if (error) {
    logger.error("[contact-proposals-watcher] query falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to list organizations.", 500, { requestId });
  }

  // ⏳ The CARD queue (#3316) joins the SAME sweep, and not a new route.
  const { data: rowsDoCard, error: erroDoCard } = await admin
    .from("lead_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", agora.toISOString());

  if (erroDoCard) {
    // A failure here does NOT take down the expiry of the contact's data proposals (the
    // ones above were already read):
    logger.error("[contact-proposals-watcher] query do card falhou", {
      error: erroDoCard.message,
      requestId,
    });
  }

  const orgs = [
    ...new Set([
      ...((rows ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
      ...((rowsDoCard ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
    ]),
  ].slice(0, ORG_LIMIT);

  let vencidas = 0;
  let itens = 0;
  let vencidasNoCard = 0;
  const comErro: string[] = [];

  for (const org of orgs) {
    try {
      const r = await vencePropostasDeDado(admin, org, agora);
      vencidas += r.vencidas;
      itens += r.itensDeCaixa;
    } catch (e) {
      // One failing org does NOT take down the others: a tenant with strange data
      // would freeze everyone's expiry, and the symptom ("nothing expired") would …
      comErro.push(org);
      logger.error("[contact-proposals-watcher] org falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }

    try {
      const r = await vencePropostasDeCampo(admin, org, agora);
      vencidasNoCard += r.vencidas;
    } catch (e) {
      comErro.push(org);
      logger.error("[contact-proposals-watcher] vencimento do card falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
  }

  return ok(
    {
      organizations: orgs.length,
      proposals_expired: vencidas,
      inbox_items: itens,
      // A name of its own, and not added into `proposals_expired`: a sweep that
      // expires 0 contact proposals and 7 card ones has to be able to say so.
      lead_field_proposals_expired: vencidasNoCard,
      orgs_with_error: comErro.length,
    },
    { requestId },
  );
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
