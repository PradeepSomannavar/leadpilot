/** THE FULL PAGE FOR A DEAL (#4151). */
import { notFound } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { hrefDeVoltar } from "@/lib/leads/pagina-do-negocio";
import { ocultarProvaMetaNaResposta } from "@/lib/leads/prova-meta-lead-submitted";
import type { Lead } from "@/lib/types/leads";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import { PaginaDoNegocio } from "./_pagina";

export const dynamic = "force-dynamic";

export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /**
   * Deliberately optional: Next ALWAYS provides it (even as `{}`), but the route
   * test renders the page without it.
   */
  searchParams?: Promise<{ voltar?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) notFound();

  const { id } = await params;
  const back = (await searchParams)?.voltar;

  const supabase = await createClient();
  // RLS sees ALL of the user's organizations (`fn_user_org_ids()`), so
  // without this filter, a link to another org's lead would open its record …
  const { data: lead } = await supabase
    .from("crm_leads")
    .select("*")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (!lead) notFound();

  // The same projection as sibling routes (board, move, clone): everything returned
  // here becomes a client-component prop, meaning it goes to the browser.
  const row = ocultarProvaMetaNaResposta(
    lead as unknown as Record<string, unknown>,
  ) as unknown as Lead;
  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("*")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", row.pipeline_id)
    .maybeSingle();

  if (!pipeline) notFound();

  // Active stages, using the same lightweight read as the pipeline page: this feeds
  // the header's stage selector (`EtapaNoDossie`).
  const { data: stages } = await supabase
    .from("crm_stages")
    .select("*")
    .eq("organization_id", activeOrg.orgId)
    .eq("pipeline_id", row.pipeline_id)
    .eq("is_archived", false)
    .order("position");

  /**
   * The SCORE and CONVERSATION come along, using the SAME criteria as the board route
   * (`app/api/v1/pipelines/[id]/board/route.ts`):
   */
  const { data: score } = await supabase
    .from("crm_lead_scores")
    .select(
      "ai_probability, ai_probability_reason, ai_probability_band, ai_probability_evidence, ai_probability_at",
    )
    .eq("organization_id", activeOrg.orgId)
    .eq("lead_id", row.id)
    .maybeSingle();

  const conversation = row.contact_id
    ? (
        await supabase
          .from("conversations")
          .select("id, last_message_preview, last_message_at, unread_count_for_assignee")
          .eq("organization_id", activeOrg.orgId)
          .eq("contact_id", row.contact_id)
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle()
      ).data
    : null;

  const deal: Lead = {
    ...row,
    ...(score && score.ai_probability !== null && score.ai_probability_band !== null
      ? {
          score: {
            probability: Number(score.ai_probability),
            reason: score.ai_probability_reason ?? "",
            band: score.ai_probability_band as NonNullable<Lead["score"]>["band"],
            factors: Array.isArray(
              (score.ai_probability_evidence as { factors?: unknown } | null)?.factors,
            )
              ? ((score.ai_probability_evidence as { factors: NonNullable<Lead["score"]>["factors"] })
                  .factors)
              : [],
            at: score.ai_probability_at,
          },
        }
      : {}),
    // `null`, never absent, for a contact without a conversation: this tells the block
    // to show "Abrir conversa" instead of disappearing (#1993).
    ...(row.contact_id
      ? {
          conversa: conversation
            ? {
                id: conversation.id,
                preview: conversation.last_message_preview,
                last_message_at: conversation.last_message_at,
                unread: conversation.unread_count_for_assignee ?? 0,
              }
            : null,
        }
      : {}),
  };

  return (
    <PaginaDoNegocio
      lead={deal}
      pipeline={pipeline as unknown as Pipeline}
      etapas={(stages ?? []) as unknown as Stage[]}
      voltarHref={hrefDeVoltar(back, row.pipeline_id)}
    />
  );
}
