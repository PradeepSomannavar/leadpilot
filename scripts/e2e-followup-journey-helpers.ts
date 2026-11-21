/**
 * Helpers de SQL cru pro E2E de jornada completa (Task 8.3):
 * `tests/e2e/followup-journey.spec.ts`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import pg from "pg";

import {
  createPgAdminClient,
  completeTurnForEnrollment,
  type TurnResult,
} from "@/lib/followup/turn-bridge";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();

const DB_URL = env.SUPABASE_DB_URL;
if (!DB_URL) throw new Error("Missing SUPABASE_DB_URL in .env.local");

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  org_id: string;
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
}

function loadCreds(): Creds {
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

function out(value: unknown): void {
  console.log(JSON.stringify(value));
}

async function main(): Promise<void> {
  const [, , cmd, ...args] = process.argv;
  const pool = new pg.Pool({ connectionString: DB_URL, max: 2 });

  try {
    switch (cmd) {
      // ---- prepara os fixtures de agente pra PUBLICAR (não só salvar draft)
      // ---- — a credential nasce sem validated_at e a sessão nasce 'STARTING' …
      case "prepare-agent-fixtures": {
        const creds = loadCreds();
        const fixtures = creds.followup_agent_fixtures;
        if (!fixtures)
          throw new Error(
            "followup_agent_fixtures ausente em .e2e-creds.json — rode seed-e2e-followup-agent.ts antes",
          );
        await pool.query(`update ai_provider_credentials set validated_at = now() where id = $1`, [
          fixtures.credential_id,
        ]);
        await pool.query(`update channel_sessions set status = 'WORKING' where id = $1`, [
          fixtures.channel_session_id,
        ]);
        out({ ok: true });
        break;
      }

      // ---- seed-silent-contact <thresholdMinutes> <tag> — contato novo +
      // ---- conversa cujo last_inbound_at já é mais velho que o threshold do …
      case "seed-silent-contact": {
        const thresholdMinutes = Number(args[0]);
        const tag = args[1] ?? "journey";
        if (!Number.isFinite(thresholdMinutes)) throw new Error("thresholdMinutes inválido");
        const creds = loadCreds();
        const fixtures = creds.followup_agent_fixtures;
        if (!fixtures) throw new Error("followup_agent_fixtures ausente em .e2e-creds.json");

        const contactName = `Cliente Silêncio E2E ${tag} ${Date.now()}`;
        const { rows: contactRows } = await pool.query<{ id: string }>(
          `insert into contacts (organization_id, display_name) values ($1, $2) returning id`,
          [creds.org_id, contactName],
        );
        const contactId = contactRows[0]!.id;

        const lastInboundAt = new Date(Date.now() - (thresholdMinutes + 5) * 60_000).toISOString();
        const { rows: convRows } = await pool.query<{ id: string }>(
          `insert into conversations (organization_id, contact_id, channel_session_id, status, last_inbound_at, last_message_at, last_message_preview)
           values ($1, $2, $3, 'open', $4, $4, 'Oi, tudo bem?')
           returning id`,
          [creds.org_id, contactId, fixtures.channel_session_id, lastInboundAt],
        );
        const conversationId = convRows[0]!.id;

        // A MENSAGEM PRECISA EXISTIR, e carimbada — mesma correção feita em
        // `e2e-elegibilidade-helpers.ts`, e pelo mesmo motivo.
        await pool.query(
          `insert into messages
             (organization_id, conversation_id, channel_session_id, contact_id,
              type, direction, status, sent_via, body, sent_at)
           values ($1, $2, $3, $4, 'text', 'inbound', 'received', 'ai', 'Oi, tudo bem?', $5)`,
          [creds.org_id, conversationId, fixtures.channel_session_id, contactId, lastInboundAt],
        );

        out({
          contactId,
          contactName,
          conversationId,
          channelSessionId: fixtures.channel_session_id,
        });
        break;
      }

      // ---- abrir-caso <conversationId> [source] — abre um agent_case como o
      // ---- agente abre, e é setup legítimo:
      case "abrir-caso": {
        const conversationId = args[0];
        const source = args[1] ?? "agent";
        if (!conversationId) throw new Error("conversationId obrigatório");
        const creds = loadCreds();
        const { rows } = await pool.query<{ id: string }>(
          `insert into agent_cases
             (organization_id, conversation_id, status, title, summary, blocker, source)
           values ($1, $2, 'awaiting_human', $3, $4, $5, $6)
           returning id`,
          [
            creds.org_id,
            conversationId,
            "Cliente pediu algo que eu não resolvo",
            "O cliente quer negociar o valor e eu não tenho alçada.",
            "precisa de alguém com alçada de desconto",
            source,
          ],
        );
        out({ caseId: rows[0]!.id, conversationId, source });
        break;
      }

      // ---- fechar-caso <caseId> — o outro lado do laço. O UPDATE de status
      // ---- dispara `ai.case_closed`, que cancela o follow-up nascido dele.
      case "fechar-caso": {
        const caseId = args[0];
        if (!caseId) throw new Error("caseId obrigatório");
        const creds = loadCreds();
        const { rowCount } = await pool.query(
          `update agent_cases set status = 'resolved', closed_at = now()
            where id = $1 and organization_id = $2`,
          [caseId, creds.org_id],
        );
        out({ caseId, atualizados: rowCount });
        break;
      }

      // ---- fast-forward-enrollment <enrollmentId> — pula o relógio:
      case "fast-forward-enrollment": {
        const enrollmentId = args[0];
        if (!enrollmentId) throw new Error("enrollmentId obrigatório");
        const { rows } = await pool.query(
          `update followup_enrollments set next_eval_at = now() - interval '1 second', claimed_until = null
           where id = $1 returning id, current_node_id, status, next_eval_at`,
          [enrollmentId],
        );
        out(rows[0] ?? null);
        break;
      }

      case "get-enrollment": {
        const enrollmentId = args[0];
        if (!enrollmentId) throw new Error("enrollmentId obrigatório");
        const { rows } = await pool.query(`select * from followup_enrollments where id = $1`, [
          enrollmentId,
        ]);
        out(rows[0] ?? null);
        break;
      }

      // ---- find-enrollment <orgId> <pointerId> <contactId> — usado logo
      // ---- após a varredura de silêncio pra descobrir o id que ela criou …
      case "find-enrollment": {
        const [orgId, pointerId, contactId] = args;
        if (!orgId || !pointerId || !contactId)
          throw new Error("orgId, pointerId, contactId obrigatórios");
        const { rows } = await pool.query(
          `select * from followup_enrollments
           where organization_id = $1 and pointer_id = $2 and contact_id = $3
           order by started_at desc limit 1`,
          [orgId, pointerId, contactId],
        );
        out(rows[0] ?? null);
        break;
      }

      // ---- find-job <contactId> <purpose> — última linha de job_queue
      // ---- (kind='followup_turn') que o engine REALMENTE enfileirou pro …
      case "find-job": {
        const [contactId, purpose] = args;
        if (!contactId || !purpose) throw new Error("contactId, purpose obrigatórios");
        const { rows } = await pool.query(
          `select id, kind, status, payload from job_queue
           where contact_id = $1 and kind = 'followup_turn' and payload->>'purpose' = $2
           order by created_at desc limit 1`,
          [contactId, purpose],
        );
        out(rows[0] ?? null);
        break;
      }

      // ---- simulate-inbound <orgId> <conversationId> <contactId> <channelSessionId> <body>
      // ---- — insere a mensagem inbound + atualiza a conversa + emite …
      case "simulate-inbound": {
        const [orgId, conversationId, contactId, channelSessionId, body] = args;
        if (!orgId || !conversationId || !contactId || !channelSessionId || !body) {
          throw new Error("orgId, conversationId, contactId, channelSessionId, body obrigatórios");
        }
        const { rows: msgRows } = await pool.query<{ id: string }>(
          `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body)
           values ($1, $2, $3, $4, 'text', 'inbound', 'received', $5)
           returning id`,
          [orgId, conversationId, channelSessionId, contactId, body],
        );
        const messageId = msgRows[0]!.id;

        await pool.query(
          `update conversations set last_inbound_at = now(), last_message_at = now(), last_message_preview = $2
           where id = $1`,
          [conversationId, body.slice(0, 280)],
        );

        const { rows: eventRows } = await pool.query<{ emit_event: string }>(
          `select emit_event($1, 'message', $2, $3::jsonb, '{}'::jsonb, $4) as emit_event`,
          [
            "message.received",
            messageId,
            JSON.stringify({
              conversation_id: conversationId,
              contact_id: contactId,
              channel_session_id: channelSessionId,
              body_preview: body.slice(0, 280),
            }),
            orgId,
          ],
        );

        out({ messageId, eventId: eventRows[0]!.emit_event });
        break;
      }

      // ---- complete-turn <orgId> <enrollmentId> <nodeId> <resultJson> — o
      // ---- SEAM:
      case "complete-turn": {
        const [orgId, enrollmentId, nodeId, resultJson] = args;
        if (!orgId || !enrollmentId || !nodeId || !resultJson) {
          throw new Error("orgId, enrollmentId, nodeId, resultJson obrigatórios");
        }
        const result = JSON.parse(resultJson) as TurnResult;
        const db = createPgAdminClient(pool);
        await completeTurnForEnrollment(db, orgId, enrollmentId, nodeId, result);
        out({ ok: true });
        break;
      }

      // ---- list-events <enrollmentId> — event_type em ordem, prova que os
      // ---- passos (action_sent, ai_classified, ...) realmente aconteceram.
      case "list-events": {
        const enrollmentId = args[0];
        if (!enrollmentId) throw new Error("enrollmentId obrigatório");
        const { rows } = await pool.query<{ event_type: string }>(
          `select event_type from followup_enrollment_events where enrollment_id = $1 order by created_at`,
          [enrollmentId],
        );
        out(rows.map((r) => r.event_type));
        break;
      }

      // ---- cleanup-flow-enrollments <pointerId> — apaga TODOS os enrollments
      // ---- de um pointer, não só o do contato desta run.
      case "cleanup-flow-enrollments": {
        const pointerId = args[0];
        if (!pointerId) throw new Error("pointerId obrigatório");
        await pool.query(
          `delete from followup_enrollment_events where enrollment_id in (select id from followup_enrollments where pointer_id = $1)`,
          [pointerId],
        );
        const { rowCount } = await pool.query(
          `delete from followup_enrollments where pointer_id = $1`,
          [pointerId],
        );
        out({ ok: true, deleted: rowCount });
        break;
      }

      // ---- cleanup-contact <contactId> — apaga o que a jornada semeou
      // ---- (mensagens → eventos de enrollment → enrollments → conversas → …
      case "cleanup-contact": {
        const contactId = args[0];
        if (!contactId) throw new Error("contactId obrigatório");
        await pool.query(
          `delete from messages where conversation_id in (select id from conversations where contact_id = $1)`,
          [contactId],
        );
        await pool.query(
          `delete from followup_enrollment_events where enrollment_id in (select id from followup_enrollments where contact_id = $1)`,
          [contactId],
        );
        await pool.query(`delete from followup_enrollments where contact_id = $1`, [contactId]);
        await pool.query(`delete from conversations where contact_id = $1`, [contactId]);
        await pool.query(`delete from contacts where id = $1`, [contactId]);
        out({ ok: true });
        break;
      }

      default:
        throw new Error(`comando desconhecido: ${cmd ?? "(vazio)"}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(
    "❌ e2e-followup-journey-helpers falhou:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
