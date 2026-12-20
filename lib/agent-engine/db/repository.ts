
import type pg from 'pg';


export type { InboxRefKind } from '@/lib/ai/inbox-destination';


export type InboxKind =
  | 'case_stale'
  | 'canal_mudo_sem_numero'
  // (migration 0589, issue #2389) A pausa de uma conexão era silenciosa para
  // todo mundo menos para quem clicou. O audit registrava, mas audit é
  // histórico para quem procura — a Central é comunicação. O item nasce no
  // `channel.disabled` e se resolve sozinho no `channel.enabled`/arquivamento,
  // sem clique (laço do canal-mudo, só que instantâneo).
  | 'canal_pausado'
  | 'appointment_outcome_required'
  | 'appointment_recovery_review'
  | 'qr_rescan'
  | 'routing_unassigned'
  // (migration 9333, #3966) O número pediu para esperar a IA qualificar e o
  // prazo venceu sem ela passar a conversa: a conversa entrou na distribuição,
  // e quem cuida do agente precisa saber que ele não está passando adiante.
  | 'routing_ia_wait_expired'
  | 'job_dead'
  | 'event_dead'
  | 'budget_exceeded'
  | 'handoff'
  | 'promotion_review'
  | 'judge_unaligned'
  | 'followup_dead'
  | 'snooze_expired'
  | 'next_action_ambiguous'
  | 'risk_backlog_seeded'
  | 'reactivation_expired'
  | 'capabilities_missing'
  | 'message_send_stuck'
  // (migration 0120) A plataforma do canal decide sozinha: reprova um modelo
  // aprovado, suspende o número, exige KYC. Nada disso chegava ao operador — a
  // descoberta acontecia no disparo que não saiu.
  //
  // Estes DOIS nomes precisam existir aqui, e não só no CHECK do banco:
  // `vocabulario-banco-x-typescript` exige que os dois vocabulários digam a
  // mesma coisa, e foi ele que pegou a primeira versão desta mudança — que
  // tinha o banco atualizado e o tipo não.
  | 'channel_template_review'
  // (migration 9327, issue #3635) O MESMO evento, no canal OFICIAL DIRETO. Kind
  // separado porque o rótulo e o destino do de cima apontam para a aba do
  // parceiro: reaproveitá-lo mandaria quem conecta pela Cloud API para a tela
  // errada. Nasce com `ref_kind='channel_session'`.
  | 'channel_template_review_direct'
  | 'channel_number_alert'
  | 'midia_nao_lida'
  | 'promise_unfulfilled'
  | 'contact_proposal_expired'
  // (migration 0292) O aviso de caso não chegou ao WhatsApp da equipe, em
  // definitivo. Nasce com `ref_kind='agent_case'` para levar AO CASO, que
  // continua esperando — um aviso que não leva ao assunto é meio aviso.
  | 'aviso_de_caso_nao_entregue'
  // (migration 0159) O degrau de AVISO do teto de gasto de IA — o que a
  // organização vê antes de qualquer parada. Existe separado de
  // `budget_exceeded` porque diz coisa diferente: um relata que algo
  // ACONTECEU e a IA segue; o outro, que ela parou. Severity 'warn'.
  | 'budget_warning'
  // (migration 0181) O material que a pessoa enviou não entrou na base de
  // conhecimento: falta chave de embedding, a extração do arquivo falhou, ou
  // nenhum trecho foi gravado. UM kind e não dois, porque quem lê a Central
  // quer saber que o material não entrou — o porquê é o corpo do aviso.
  | 'conhecimento_nao_indexado'
  // (migration 0232) Chamada de voz que TOCOU e ninguém atendeu — inbound
  // encerrada sem nunca ter passado por `connected`. O `end_reason` do upstream
  // não distingue "tocou e ninguém pegou" de "o operador recusou", e para quem
  // lê a Central os dois pedem a mesma coisa: alguém precisa ligar de volta.
  | 'voice_call_missed'
  | 'proposal_expired_notice'
  | 'proposal_acceptance_rate_drop'
  | 'proposal_promised_not_created'
  // (migration 0312) O fluxo de follow-up PUBLICADO que nunca vai disparar:
  // gatilho automático só enrolla se um agente publicado arma o ponteiro, e sem
  // esse vínculo os produtores saem por `pointers_armados = 0` em silêncio —
  // `active` na tela, morto no motor. Quem abre e quem FECHA é o mesmo cron
  // (`followup-sem-agente`): o aviso some sozinho quando o vínculo aparece.
  | 'followup_sem_agente'
  // (migration 0500) O Jev percebeu, onde a regra de hoje não viu nada, um
  // pedido para falar com uma pessoa ou para parar de receber mensagens, e a
  // empresa escolheu "Avisar a equipe" (`lib/ai/decision/requests.ts`). Um por
  // conversa e pedido (índice único), com `ref_kind='conversation'`. Os dois
  // fecham com a conversa encerrada; o de falar com uma pessoa também quando
  // ela fica com uma pessoa (assumida ou passada); o de parar de receber, não —
  // ele pede assumir E o PARAR — e fecha quando o contato é bloqueado (gatilhos
  // da 0500). O Jev só avisa.
  | 'jev_pedido_de_humano'
  | 'jev_parar_de_receber'
  // Proposta presa em `enviando` há mais de 5min — o cron `proposta-travada`
  // a devolveu a rascunho sozinho, sem reenviar nada.
  | 'proposta_travada'
  // A proposta rascunhada pela IA precisa de revisão de uma pessoa — a Central
  // acompanha até resolver.
  | 'proposta_pronta_para_revisao'
  // (migration 0501) A organização voltou de uma suspensão e há conversas que
  // receberam mensagem enquanto ela estava parada. A IA não respondeu e não vai
  // responder sozinha, então quem abre o Inbox é uma pessoa. Nasce sem referência.
  | 'org_reativada'
  // (migration 0601) Cobrança do revendedor: os avisos da régua ao admin da
  // empresa (sem referência) e o de 80% do teto de IA do plano (ref_kind plano).
  | 'cobranca'
  // (migration 0614) O admin da plataforma trocou o e-mail de login de uma
  // pessoa da equipe. O aviso leva o nome e a data, nunca o endereço — é
  // gravado pela rota `PATCH /api/v1/admin/tenants/[id]/members/[userId]/email`.
  | 'email_de_login_trocado'
  // (migration 0655, issue #2529) O prazo da tarefa pede gente ANTES de vencer
  // (`task_due`) e pede quando ela vence sem conclusão (`task_overdue`). Dois
  // kinds, e não um: quem lê a Central decide pelo rótulo se ainda dá tempo de
  // concluir ou se já é reagendamento — e o cron que os emite decide qual dos
  // dois dispara pela MESMA lista (`lib/tasks/reminder-preference.ts`).
  | 'task_due'
  | 'task_overdue'
  // (migration 9033, Spec 32) Dois avisos da recuperação das conversas da queda.
  // `recuperacao_da_queda` é o resumo da conexão (um aberto por conexão, atualizado
  // numa queda nova). `cliente_sem_resposta_na_queda` é um por conversa cujo cliente
  // escreveu enquanto o número estava fora e ninguém respondeu. Os dois têm índice
  // único parcial de aberto, e é o banco que fecha a corrida.
  | 'recuperacao_da_queda'
  | 'cliente_sem_resposta_na_queda'
  // (migration 9027, issue #3371) A conta da assinatura do ChatGPT desconectou
  // e a renovação foi recusada: 107 turnos com 401 no cliente Obralivre, ~26 h
  // sem resposta e a Central vazia. UM item por incidente (índice único
  // parcial), fechado sozinho quando o login volta pela tela de Credenciais.
  | 'assinatura_desconectada'
  | 'other';

export interface InboxItemRow {
  id: string;
  organization_id: string | null;
  kind: InboxKind;
  severity: 'info' | 'warn' | 'critical';
  title: string;
  body: string | null;
  ref_kind: string | null;
  ref_id: string | null;
  status: 'open' | 'ack' | 'resolved';
  created_at: Date;
}

function one<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`expected one row from ${what}, got none`);
  }
  return row;
}


export type InboxDedupe = 'kind' | 'kind_e_ref' | 'kind_e_titulo' | 'kind_ref_e_titulo';


const INBOX_KIND_DB: Partial<Record<InboxKind, string>> = {
  assinatura_desconectada: 'subscription_disconnected',
  aviso_de_caso_nao_entregue: 'case_notice_undelivered',
  canal_mudo_sem_numero: 'silent_channel_without_number',
  canal_pausado: 'channel_paused',
  cliente_sem_resposta_na_queda: 'customer_unanswered_during_outage',
  cobranca: 'billing',
  conhecimento_nao_indexado: 'knowledge_not_indexed',
  email_de_login_trocado: 'login_email_changed',
  followup_sem_agente: 'followup_without_agent',
  jev_parar_de_receber: 'jev_opt_out_request',
  jev_pedido_de_humano: 'jev_human_request',
  midia_nao_lida: 'unread_media',
  org_reativada: 'org_reactivated',
  proposta_pronta_para_revisao: 'proposal_ready_for_review',
  proposta_travada: 'proposal_send_stuck',
  recuperacao_da_queda: 'outage_recovery',
  routing_ia_wait_expired: 'routing_ai_wait_expired',
};

export async function insertInboxItem(
  db: Pick<pg.Pool, "query">,
  tenantId: string | null,
  input: { kind: InboxKind; title: string; severity?: InboxItemRow['severity']; body?: string; refKind?: string; refId?: string },
  dedupe?: InboxDedupe,
): Promise<InboxItemRow | null> {
  const dbKind = INBOX_KIND_DB[input.kind] ?? input.kind;
  const dbRefKind = input.refKind === 'plano' ? 'plan' : (input.refKind ?? null);
  const values = [
    tenantId,
    dbKind,
    input.severity ?? 'warn',
    input.title,
    input.body ?? null,
    dbRefKind,
    input.refId ?? null,
  ];

  if (dedupe === undefined) {
    const { rows } = await db.query<InboxItemRow>(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      values,
    );
    return one(rows, 'agent_inbox_items');
  }



  try {
    const { rows } = await db.query<InboxItemRow>(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       select $1, $2, $3, $4, $5, $6, $7
        where not exists (
          select 1 from agent_inbox_items
           where organization_id is not distinct from $1
             and kind = $2
             and status = 'open'
             and ($8 = false or (ref_kind is not distinct from $6 and ref_id is not distinct from $7))
             and ($9 = false or title = $4)
        )
       returning *`,
      [
        ...values,
        dedupe === 'kind_e_ref' || dedupe === 'kind_ref_e_titulo',
        dedupe === 'kind_e_titulo' || dedupe === 'kind_ref_e_titulo',
      ],
    );
    return rows[0] ?? null;
  } catch (err) {


    if (isCollisionOfKeyUnique(err)) return null;
    throw err;
  }
}


function isCollisionOfKeyUnique(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export async function listOpenInboxItems(db: pg.Pool, tenantId: string): Promise<InboxItemRow[]> {
  const { rows } = await db.query<InboxItemRow>(
    `select * from agent_inbox_items
     where organization_id = $1 and status = 'open'
     order by created_at desc`,
    [tenantId],
  );
  return rows;
}
