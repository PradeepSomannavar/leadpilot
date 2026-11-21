"use server";

/**
 * Server Action: create the tenant's first ai_agent (default) and stamp the
 * onboarding state. Uses canonical Spec 05 defaults baked into ai_agents.
 */
import { redirect } from "next/navigation";
import { z } from "zod";

import { publishFirstVersion } from "@/lib/ai/agents/first-publication";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiAgentDefaultSchema, type PromptTemplate } from "@/lib/schemas/onboarding";
import { publicarMemoriaDaOrg } from "@/lib/ai/memoria-da-org";
import {
  requireOnboardingCtx,
  patchOnboardingState,
  loadOnboardingState,
  OnboardingError,
} from "./_shared";

/** How the agent speaks. */
function describeWorkplace(business: string, businessActivity: string | undefined): string {
  return businessActivity ? `${business}, which is: ${businessActivity}` : business;
}

const PROMPT_BODIES: Record<PromptTemplate, (workplace: string) => string> = {
  ecommerce_friendly: (n) =>
    `You serve the customers of ${n}. Speak in a warm, friendly way, like someone who enjoys helping. Greet them, understand what the person needs and offer clear options. Confirm the details before acting.`,
  ecommerce_professional: (n) =>
    `You serve the customers of ${n}. Speak in an objective, courteous and professional way. Get straight to the point without sounding cold, and always finish by pointing out the next step.`,
  support_minimal: (n) =>
    `You serve the customers of ${n}. Reply in short sentences, ask only for what's needed and call someone from the team as soon as the question goes beyond what you can handle.`,
};

/** This organization's default agent, as needed by this step. */
interface OnboardingAgent {
  id: string;
  published_version_id: string | null;
}

/**
 * What happened to the 1st version — and why "no channel" and "could not
 * tell" are SEPARATE outcomes.
 */

export type CreateAgentResult =
  /**
   * The agent exists. A present `publish_error` means it remained a DRAFT
   * because the publish decision could not be made;
   */
  /**
   * `publish_blocked_by` tells the screen WHICH cause to explain. Without it, the
   * alert always claimed it was a channel issue ("could not read the numbers for …
   */
  | {
      ok: true;
      agent_id: string;
      publish_error?: string;
      publish_blocked_by?: "canal" | "modelo" | "chave";
      /** Provider whose key was pasted into the wizard but not yet confirmed. */
      chave_em_verificacao?: string;
      provider?: string;
      /** An empty catalog and a catalog with no suitable model call for opposite advice. */
      motivo_do_modelo?: "catalogo_vazio" | "nenhum_com_ferramentas";
      /** The house rules were not saved — the agent still exists. */
      regras_nao_salvas?: string;
    }
  | {
      ok: false;
      error: "auth_required" | "no_active_org" | "invalid_input" | "db_error";
      details?: unknown;
    };

export async function createDefaultAgent(formData: FormData): Promise<CreateAgentResult> {
  let ctx;
  try {
    ctx = await requireOnboardingCtx();
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, error: err.code as never };
    throw err;
  }

  const raw = {
    name: String(formData.get("name") ?? "AI agent").trim(),
    prompt_template: String(formData.get("prompt_template") ?? "ecommerce_friendly"),
    regras_da_casa: String(formData.get("regras_da_casa") ?? "").trim() || undefined,
  };

  let input;
  try {
    input = aiAgentDefaultSchema.parse(raw);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return { ok: false, error: "invalid_input", details: err.flatten() };
    }
    throw err;
  }

  const admin = createAdminClient();

  // The business sector the owner entered in the first step. A failed read does
  // NOT break this step:
  let businessActivity: string | undefined;
  try {
    const { state } = await loadOnboardingState(ctx.orgId);
    businessActivity = state.welcome?.o_que_faz;
  } catch {
    businessActivity = undefined;
  }

  const systemPrompt = PROMPT_BODIES[input.prompt_template](describeWorkplace(ctx.orgName, businessActivity));

  // Onboarding has ONE default agent per organization, and the database already
  // enforces that:
  const { data: reusedAgent, error: reuseErr } = await admin
    .from("ai_agents")
    .update({ name: input.name, system_prompt: systemPrompt, is_active: true })
    .eq("organization_id", ctx.orgId)
    .eq("is_default", true)
    .select("id, published_version_id")
    .maybeSingle();

  if (reuseErr) {
    return { ok: false, error: "db_error", details: reuseErr.message };
  }

  let agent: OnboardingAgent | null = reusedAgent;
  if (!agent) {
    const { data, error } = await admin
      .from("ai_agents")
      .insert({
        organization_id: ctx.orgId,
        name: input.name,
        system_prompt: systemPrompt,
        // `mcp_agent`, not the database default `rag_bot`.
        kind: "mcp_agent",
        is_default: true,
        is_active: true,
        created_by: ctx.userId,
      })
      .select("id, published_version_id")
      .single();

    if (error || !data) {
      return { ok: false, error: "db_error", details: error?.message };
    }
    agent = data;
  }

  // The house rules apply to EVERY agent in the organization, so they go into
  // organization memory — the same place the Memory screen later edits — not …
  let unsavedRules: string | null = null;
  if (input.regras_da_casa) {
    const pub = await publicarMemoriaDaOrg(admin, ctx.orgId, ctx.userId, input.regras_da_casa);
    if (!pub.ok) unsavedRules = pub.mensagem;
  }

  const publication = await publishFirstVersion(admin, ctx.orgId, agent, systemPrompt, ctx.userId);

  // Record state, audit, and emit the event for EVERY publishing outcome: the
  // agent exists, and the onboarding step is "set up AI", not "publish".
  try {
    await patchOnboardingState(ctx.orgId, {
      ai: { agent_id: agent.id, prompt_template: input.prompt_template },
    });
  } catch (err) {
    if (err instanceof OnboardingError)
      return { ok: false, error: "db_error", details: err.message };
    throw err;
  }

  await audit({
    action: "onboarding.ai_configured",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "ai_agent",
    resourceId: agent.id,
    metadata: {
      prompt_template: input.prompt_template,
      name: input.name,
      published: publication.published,
      ...(publication.published ? {} : { publish_blocked_by: publication.reason }),
    },
  });

  // Emit a domain event for downstream listeners (Spec 01 §7 event log).
  await admin.from("event_log").insert({
    organization_id: ctx.orgId,
    event_type: "ai_agent.created",
    // NOT NULL without a default — see `tests/unit/evento-de-publicacao-tem-dono.test.ts`.
    entity_kind: "ai_agent",
    payload: { agent_id: agent.id, source: "onboarding", published: publication.published },
  });

  // Could not TELL whether a channel exists: do not publish (fail closed on the action)
  // or advance (fail open on information) — the screen explains and offers a way forward.
  if (!publication.published && publication.reason === "failed") {
    return {
      ok: true,
      agent_id: agent.id,
      publish_error: publication.message,
      publish_blocked_by: "canal",
      ...(unsavedRules ? { regras_nao_salvas: unsavedRules } : {}),
    };
  }

  // Same policy, different cause: the provider chosen during installation does not
  // yet have a model in this installation's catalog (OpenRouter's only arrives in the cron …
  if (!publication.published && publication.reason === "sem_chave") {
    return {
      ok: true,
      agent_id: agent.id,
      publish_blocked_by: "chave",
      provider: publication.provider,
      // The pasted key exists, but the provider has not confirmed it. The screen
      // uses this to avoid asking again for a key the person already pasted.
      ...(publication.chaveEmVerificacao
        ? { chave_em_verificacao: publication.chaveEmVerificacao }
        : {}),
      ...(unsavedRules ? { regras_nao_salvas: unsavedRules } : {}),
    };
  }

  if (!publication.published && publication.reason === "no_model") {
    return {
      ok: true,
      agent_id: agent.id,
      publish_blocked_by: "modelo",
      provider: publication.provider,
      motivo_do_modelo: publication.motivo,
      ...(unsavedRules ? { regras_nao_salvas: unsavedRules } : {}),
    };
  }

  // The agent was published, but the house rules were not saved. The step
  // completed; the text the person entered was not saved.
  if (unsavedRules) {
    return { ok: true, agent_id: agent.id, regras_nao_salvas: unsavedRules };
  }

  redirect("/onboarding");
}

export async function skipAi(): Promise<void> {
  const ctx = await requireOnboardingCtx();
  await patchOnboardingState(ctx.orgId, {
    ai: { agent_id: "", prompt_template: "skipped", skipped: true },
  });
  redirect("/onboarding");
}
