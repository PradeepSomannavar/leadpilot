import type { Queryable } from "@/lib/agent-engine/queue/queue";

/**
 * Uma sugestão de resposta já gravada em `ai_reply_drafts`, com o estado que
 * o painel de revisão deve realmente mostrar.
 */
export type SugestaoDaConversa = {
  id: string;
  revision: string;
  original_body: string | null;
  edited_body: string | null;
  approved_body: string | null;
  proposals: unknown;
  feedback: unknown;
  error_code: string | null;
  created_at: Date;
  status: string;
};

/**
 * As cinco sugestões mais recentes de uma conversa, da mais recente para a
 * mais antiga, com o estado **recalculado** no momento da leitura.
 */
export async function listarSugestoesDaConversa(
  db: Queryable,
  organizationId: string,
  conversationId: string,
): Promise<SugestaoDaConversa[]> {
  const { rows } = await db.query<SugestaoDaConversa>(
    `select d.id, d.revision::text, d.original_body, d.edited_body, d.approved_body, d.proposals, d.feedback, d.error_code, d.created_at,
  case
    when d.status in ('generating','pending','approved')
         and not fn_reply_context_current(d.organization_id, d.id) then 'stale'
    when d.status = 'failed' and d.approved_body is null and (
           exists (select 1 from conversations c
                    where c.organization_id = d.organization_id and c.id = d.conversation_id
                      and c.reply_context_revision <> d.context_revision)
        or exists (select 1 from messages m
                    where m.organization_id = d.organization_id and m.conversation_id = d.conversation_id
                      and m.direction = 'outbound' and m.status <> 'failed'
                      and m.created_at > d.created_at)
         ) then 'stale'
    else d.status
  end as status
from ai_reply_drafts d
where d.organization_id = $1 and d.conversation_id = $2
order by d.created_at desc limit 5`,
    [organizationId, conversationId],
  );
  return rows;
}
