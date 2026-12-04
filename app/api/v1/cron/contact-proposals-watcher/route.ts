/** Cron — closes the proposals nobody decided (spec 17 §4b). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { vencePropostasDeDado } from "@/lib/contacts/proposta-de-dado";
import { vencePropostasDeCampo } from "@/lib/leads/proposta-de-campos-por-documento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap per invocation — the next pass picks up the rest. */
const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = new Date();

  // Only those WITH an expired proposal. Sweeping every organization every hour to
  // find nothing is cost with no information.
  const { data: rows, error } = await admin
    .from("contact_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", now.toISOString());

  if (error) {
    logger.error("[contact-proposals-watcher] query falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to list organizations.", 500, { requestId });
  }

  // ⏳ The CARD queue (#3316) joins the SAME sweep, and not a new route.
  const { data: cardRows, error: cardError } = await admin
    .from("lead_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", now.toISOString());

  if (cardError) {
    // A failure here does NOT take down the expiry of the contact's data proposals (the
    // ones above were already read):
    logger.error("[contact-proposals-watcher] query do card falhou", {
      error: cardError.message,
      requestId,
    });
  }

  const orgs = [
    ...new Set([
      ...((rows ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
      ...((cardRows ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
    ]),
  ].slice(0, ORG_LIMIT);

  let expired = 0;
  let inboxItems = 0;
  let expiredOnCard = 0;
  const withError: string[] = [];

  for (const org of orgs) {
    try {
      const r = await vencePropostasDeDado(admin, org, now);
      expired += r.vencidas;
      inboxItems += r.itensDeCaixa;
    } catch (e) {
      // One failing org does NOT take down the others: a tenant with strange data
      // would freeze everyone's expiry, and the symptom ("nothing expired") would …
      withError.push(org);
      logger.error("[contact-proposals-watcher] org falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }

    try {
      const r = await vencePropostasDeCampo(admin, org, now);
      expiredOnCard += r.vencidas;
    } catch (e) {
      withError.push(org);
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
      proposals_expired: expired,
      inbox_items: inboxItems,
      // A name of its own, and not added into `proposals_expired`: a sweep that
      // expires 0 contact proposals and 7 card ones has to be able to say so.
      lead_field_proposals_expired: expiredOnCard,
      orgs_with_error: withError.length,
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
