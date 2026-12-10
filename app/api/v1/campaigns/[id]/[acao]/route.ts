/**
 * POST /api/v1/campaigns/:id/:action — prepare, start, schedule, pause,
 * resume, cancel, duplicate, and test.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { requireRole } from "@/lib/auth/require-role";
import {
  scheduleAction,
  cancelAction,
  loadCampaign,
  duplicateAction,
  startAction,
  pauseAction,
  prepareAction,
  testAction,
  type Outcome,
} from "@/lib/campaigns/actions";
import { scheduleSchema, testSchema } from "@/lib/campaigns/schemas";
import { channelKnobs } from "@/lib/automation/channel-window";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const ACTIONS = [
  "preparar",
  "iniciar",
  "agendar",
  "pausar",
  "retomar",
  "cancelar",
  "duplicar",
  "testar",
] as const;

type Action = (typeof ACTIONS)[number];

function isAction(value: string): value is Action {
  return (ACTIONS as readonly string[]).includes(value);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; acao: string }> },
): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id, acao: action } = await ctx.params;

  if (!isAction(action)) {
    return fail("not_found", t("Unknown campaign action."), 404, { requestId });
  }

  // Admin client because two actions SEND (test and, by extension, preparation
  // reads contacts across the whole organization).
  const admin = createAdminClient();
  const loaded = await loadCampaign(admin, authz.org.orgId, id);
  if (!loaded.ok) {
    return fail(loaded.codigo, t(loaded.mensagem), loaded.status, { requestId });
  }
  const campaign = loaded.campanha;
  const now = new Date();

  let outcome: Outcome<Record<string, unknown>>;
  let auditedAction: AuditAction | null = null;
  let extra: Record<string, unknown> = {};

  switch (action) {
    case "preparar": {
      outcome = await prepareAction(admin, campaign, now);
      auditedAction = "campaign.prepared";
      break;
    }
    case "iniciar":
    case "retomar": {
      const r = await startAction(admin, campaign, now);
      outcome = r;
      auditedAction = r.ok && r.retomada ? "campaign.resumed" : "campaign.started";
      break;
    }
    case "agendar": {
      const parsed = scheduleSchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) {
        return fail("validation_failed", t("Enter the scheduled date."), 422, { requestId });
      }
      outcome = await scheduleAction(admin, campaign, new Date(parsed.data.scheduled_at), now);
      auditedAction = "campaign.scheduled";
      extra = { scheduled_at: parsed.data.scheduled_at };
      break;
    }
    case "pausar": {
      outcome = await pauseAction(admin, campaign, now);
      auditedAction = "campaign.paused";
      break;
    }
    case "cancelar": {
      outcome = await cancelAction(admin, campaign, now);
      auditedAction = "campaign.cancelled";
      break;
    }
    case "duplicar": {
      outcome = await duplicateAction(admin, campaign, authz.user.id);
      auditedAction = "campaign.duplicated";
      break;
    }
    case "testar": {
      if (campaign.channel_session_id === null) {
        return fail(
          "campanha_conteudo_invalido",
          t("Email campaigns aren't sent yet: this delivery stores the subject, body and audience. Sending comes in the next slice."),
          422,
          { requestId },
        );
      }
      const parsed = testSchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) {
        return fail("validation_failed", t("Choose a contact for the test."), 422, { requestId });
      }
      // The time zone is the NUMBER's (`channel_knobs`), the same one used by the sending
      // window — the test greeting must be what the recipient would see.
      const knobs = await channelKnobs(admin, authz.org.orgId, campaign.channel_session_id);
      outcome = await testAction(admin, campaign, parsed.data.contact_id, now, knobs.timezone);
      auditedAction = "campaign.test_sent";
      break;
    }
  }

  if (!outcome.ok) {
    // Failure after saving (cancellation without the queue closed): the state
    // changed, so the audit trail records what was saved — and the response, the error.
    if (auditedAction && outcome.gravado) {
      void audit({
        action: auditedAction,
        actorUserId: authz.user.id,
        organizationId: authz.org.orgId,
        resourceType: "campaign",
        resourceId: campaign.id,
        requestId,
        metadata: { ...extra, ...outcome.gravado },
      });
    }
    return fail(outcome.codigo, t(outcome.mensagem), outcome.status, { requestId });
  }

  if (auditedAction) {
    void audit({
      action: auditedAction,
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "campaign",
      resourceId: campaign.id,
      requestId,
      // No phone number, no message text: an ID and count are enough to answer "who
      // sent this, and when?".
      metadata: { ...extra, ...withoutOk(outcome) },
    });
  }

  return ok(withoutOk(outcome), { requestId });
}

/** The response body without `ok`, which is noise for anyone reading `{ data }`. */
function withoutOk(d: { ok: true } & Record<string, unknown>): Record<string, unknown> {
  const { ok: _ignored, ...rest } = d;
  return rest;
}
