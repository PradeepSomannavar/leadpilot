import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/api/wrappers';
import { audit } from '@/lib/audit';
import { requireRole } from '@/lib/auth/require-role';
import { requireSupportWrite } from '@/lib/impersonate/support';
import { createAdminClient } from '@/lib/supabase/admin';

const bodySchema = z.object({
  revisao: z.enum(['correto', 'incorreto']).nullable(),
  agent_id_esperado: z.string().uuid().nullable().optional(),
}).strict().refine((v) => v.revisao === 'incorreto' || !v.agent_id_esperado, {
  message: 'An expected agent only fits an incorrect review.',
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const authz = await requireRole('admin', { requestId, resource: 'jev_router_decisions' });
  if (!authz.ok) return authz.response;
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail('invalid_request', 'Invalid ID.', 400, { requestId });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('invalid_body', 'Invalid review.', 422, { requestId, details: parsed.error.issues });
  const db = createAdminClient();
  const table = db.from('jev_router_decisions' as 'jev_observacoes');
  const { data: current, error } = await table.select('id,router_id,revisao,agent_id_esperado')
    .eq('organization_id', authz.org.orgId).eq('id', id).maybeSingle();
  if (error) return fail('query_failed', 'Couldn\'t load the decision.', 500, { requestId });
  if (!current) return fail('not_found', 'Decision not found.', 404, { requestId });
  const before = current as unknown as { router_id: string; revisao: string | null; agent_id_esperado: string | null };
  const expected = parsed.data.revisao === 'incorreto' ? parsed.data.agent_id_esperado ?? null : null;
  if (expected) {
    const member = await db.from('ai_router_members').select('agent_id')
      .eq('organization_id', authz.org.orgId).eq('router_id', before.router_id).eq('agent_id', expected).maybeSingle();
    if (member.error) return fail('query_failed', 'Couldn\'t check the expected agent.', 500, { requestId });
    if (!member.data) return fail('invalid_body', 'Escolha um agente deste roteador.', 422, { requestId });
  }
  if (before.revisao === parsed.data.revisao && before.agent_id_esperado === expected) {
    return ok({ alterado: false }, { requestId });
  }
  const { error: updateError } = await db.from('jev_router_decisions' as 'jev_observacoes')
    .update({ revisao: parsed.data.revisao, agent_id_esperado: expected,
      revisado_por: parsed.data.revisao ? authz.user.id : null,
      revisado_em: parsed.data.revisao ? new Date().toISOString() : null } as never)
    .eq('organization_id', authz.org.orgId).eq('id', id);
  if (updateError) return fail('save_failed', 'We couldn\'t save the review.', 500, { requestId });
  void audit({ action: 'ai.router_decision_reviewed', organizationId: authz.org.orgId,
    actorUserId: authz.user.id, resourceType: 'ai_router_decision', resourceId: id,
    requestId, metadata: { revisao: parsed.data.revisao, agent_id_esperado: expected } });
  return ok({ alterado: true }, { requestId });
}
