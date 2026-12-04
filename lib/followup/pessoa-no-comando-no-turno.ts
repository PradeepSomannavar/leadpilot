
import type pg from 'pg';

import { isLeadInHandoff } from '@/lib/agent-engine/agent/human-handoff';
import { lerEstadoDoComando, opcaoLiberaEnvio } from './envio-com-o-dono';
import { ACTION_RECHECK_MAX_MS } from './node-handlers';

export type DesfechoDaPessoaNoComando = { kind: 'adiada'; ate: Date } | { kind: 'cancelada' } | null;

export async function aplicarPessoaNoComandoAoTurno(
  pool: pg.Pool,
  target: {
    organizationId: string;
    enrollmentId: string;
    nodeId: string;
    contactId: string;

    passoDeTexto: boolean;
  },
  now: Date,
): Promise<DesfechoDaPessoaNoComando> {
  if (!(await isLeadInHandoff(pool, target.organizationId, target.contactId))) return null;

  const { rows } = await pool.query<{
    status: string;
    current_node_id: string;
    steps_taken: number;
    handoff_policy: string | null;
    fim_do_silencio_ms: number | null;
    send_when_assigned: boolean;
  }>(
    `select e.status, e.current_node_id, e.steps_taken, p.handoff_policy, p.send_when_assigned,
            (select (extract(epoch from max(v.bot_silenced_until)) * 1000)::float8 from conversations v
              where v.organization_id = e.organization_id and v.contact_id = e.contact_id
                and v.bot_silenced_until is not null and v.bot_silenced_until <> 'infinity') as fim_do_silencio_ms
       from followup_enrollments e
       join followup_flow_pointers p on p.id = e.pointer_id and p.organization_id = e.organization_id
      where e.organization_id = $1 and e.id = $2`,
    [target.organizationId, target.enrollmentId],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.current_node_id !== target.nodeId) return null;
  if (row.status !== 'active' && row.status !== 'waiting_reply') return null;

  const policy = row.handoff_policy === 'allow' || row.handoff_policy === 'cancel' ? row.handoff_policy : 'pause';
  if (policy === 'allow') return null;


  if (row.send_when_assigned === true && target.passoDeTexto) {
    const state = await lerEstadoDoComando(pool, target);
    if (opcaoLiberaEnvio(true, state)) return null;
  }

  if (policy === 'pause') {
    const cap = now.getTime() + ACTION_RECHECK_MAX_MS;

    const end = row.fim_do_silencio_ms ?? cap;
    return { kind: 'adiada', ate: new Date(end > now.getTime() ? Math.min(end, cap) : cap) };
  }

  // O evento e a mudança de estado andam juntos: sem o evento (já aplicado
  // nesta ocupação do nó), nada muda — mesma idempotência de `applyStep`.
  const { rowCount } = await pool.query(
    `with ev as (
       insert into followup_enrollment_events
         (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
       values ($1, $2, $3, 'reactivity_handoff_cancel', '{"reason":"pessoa_no_comando"}'::jsonb, $4)
       on conflict (enrollment_id, idempotency_key) where idempotency_key is not null do nothing
       returning 1
     )
     update followup_enrollments
        set status = 'cancelled',
            outcome = 'handoff',
            cancel_reason = 'pessoa_no_comando',
            completed_at = $5::timestamptz,
            next_eval_at = null,
            claimed_until = null,
            updated_at = $5::timestamptz
      where organization_id = $1 and id = $2 and status in ('active', 'waiting_reply')
        and exists (select 1 from ev)`,
    [
      target.organizationId,
      target.enrollmentId,
      row.current_node_id,
      `pessoa_no_comando:${row.current_node_id}:${row.steps_taken}`,
      now.toISOString(),
    ],
  );
  return rowCount ? { kind: 'cancelada' } : null;
}
