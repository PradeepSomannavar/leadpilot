import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runFollowupTick, type AdminClient, type FollowupJobRequest } from "@/lib/followup/engine";
import { describeEvent, nodeSummary } from "@/lib/followup/eventos-legiveis";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import type { EnrollmentEventRef, EnrollmentRow } from "@/lib/followup/node-handlers";
import { applyReactivityEvent, type ReactivityAdminClient } from "@/lib/followup/reactivity";
import { completeTurnForEnrollment, type TurnBridgeAdminClient } from "@/lib/followup/turn-bridge";

import {
  inscricoesDeDemonstracao,
  PONTEIRO_DE_DEMONSTRACAO,
  type InscricaoDeDemonstracao,
  type PassoDeDemonstracao,
} from "../../scripts/lib/followups-de-demonstracao";
import { GRAFO_DE_DEMONSTRACAO } from "../../scripts/lib/grafo-de-demonstracao";

const ROOT = process.cwd();
const ORG = "87500000-0000-4000-8000-0000000000f1";
const POINTER = "87500000-0000-4000-8000-0000000000f2";
const VERSION = "87500000-0000-4000-8000-0000000000f3";
const CONVERSATION = "87500000-0000-4000-8000-0000000000f4";
const EVENT_OF_SERVICE = "87500000-0000-4000-8000-0000000000f5";
const NOW = Date.parse("2026-09-15T12:00:00.000Z");

const GRAPH = flowGraphSchema.parse(GRAFO_DE_DEMONSTRACAO);
const ENROLLMENTS = inscricoesDeDemonstracao(NOW, EVENT_OF_SERVICE);

function idOfRegistration(i: number): string {
  return `87500000-0000-4000-8000-00000000010${i}`;
}

function idContact(i: number): string {
  return `87500000-0000-4000-8000-00000000020${i}`;
}



function filesTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pathLocal = path.join(dir, name);
    if (statSync(pathLocal).isDirectory()) return name === "node_modules" ? [] : filesTs(pathLocal);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pathLocal] : [];
  });
}


const WRITES_IN_TRAIL =
  /from\(\s*["']followup_enrollment_events["']\s*\)\s*\.insert|insert\s+into\s+(?:public\.)?followup_enrollment_events/;

const ESCRITORES = ["lib", "app"]
  .flatMap((d) => filesTs(path.join(ROOT, d)))
  .filter((file) => WRITES_IN_TRAIL.test(readFileSync(file, "utf8")));

describe("demo track vocabulary", () => {
  it("the instrument finds the motor writers (control)", () => {
    const relativos = ESCRITORES.map((a) => path.relative(ROOT, a));
    expect(relativos).toEqual(
      expect.arrayContaining(["lib/followup/engine.ts", "lib/followup/turn-bridge.ts", "lib/followup/reactivity.ts"]),
    );
  });

  it("every step code is a literal that some track writer writes", () => {
    const sources = ESCRITORES.map((a) => readFileSync(a, "utf8"));
    for (const [i, registration] of ENROLLMENTS.entries()) {
      for (const step of registration.passos(idOfRegistration(i))) {
        expect(
          sources.some((source) => source.includes(`"${step.event_type}"`)),
          `"${registration.contato.nome}": nenhum código que escreve a trilha grava "${step.event_type}"`,
        ).toBe(true);
      }
    }
  });

  it("the screen knows how to say each step — none fall into the 'Step registered by the motor'", () => {
    const inValue = Object.fromEntries(GRAPH.nodes.map((n) => [n.id, nodeSummary(n)]));
    for (const [i, registration] of ENROLLMENTS.entries()) {
      for (const [j, step] of registration.passos(idOfRegistration(i)).entries()) {
        const readable = describeEvent({ id: `p${j}`, ...step }, inValue, "pt-BR");
        expect(readable.detalhe ?? "", `"${registration.contato.nome}", passo ${step.event_type}`).not.toMatch(/^código:/);
        expect(readable.onde, `"${registration.contato.nome}": o passo aponta para um nó fora do grafo`).not.toMatch(
          /não existe mais/,
        );
      }
    }
  });
});



describe("demo track dates", () => {
  it("start at the beginning of registration, move forward and do not go beyond now", () => {
    for (const [i, registration] of ENROLLMENTS.entries()) {
      const start = Date.parse(registration.estado.started_at);
      let previous = start;
      const steps = registration.passos(idOfRegistration(i));
      expect(steps.length, `"${registration.contato.nome}" sem trilha`).toBeGreaterThan(0);
      for (const step of steps) {
        const when = Date.parse(step.created_at);
        expect(when, `"${registration.contato.nome}": ${step.event_type} antes do passo anterior ou do início`).toBeGreaterThanOrEqual(previous);
        previous = when;
      }
      expect(previous, `"${registration.contato.nome}": trilha no futuro`).toBeLessThanOrEqual(NOW);
      expect(Date.parse(registration.estado.updated_at), `"${registration.contato.nome}": updated_at`).toBe(previous);
      if (registration.estado.next_eval_at) {
        expect(Date.parse(registration.estado.next_eval_at), `"${registration.contato.nome}": relógio vencido`).toBeGreaterThan(NOW);
      }
    }
  });

  it("the Queue shows the four states", () => {
    expect(ENROLLMENTS.map((i) => i.estado.status).sort()).toEqual(
      ["active", "completed", "paused_handoff", "waiting_reply"].sort(),
    );
  });
});



interface RowEvent extends EnrollmentEventRef {
  node_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  created_at: string;
}

class DatabaseInMemory implements TurnBridgeAdminClient, ReactivityAdminClient {
  relogio = 0;
  readonly eventos: RowEvent[] = [];
  readonly jobs: FollowupJobRequest[] = [];

  constructor(public inscricao: EnrollmentRow) {}

  async claimDueEnrollments(limit: number, leaseSeconds: number): Promise<EnrollmentRow[]> {
    const e = this.inscricao;
    const devida =
      (e.status === "active" || e.status === "waiting_reply") &&
      e.next_eval_at !== null &&
      Date.parse(e.next_eval_at) <= this.relogio &&
      (e.claimed_until === null || Date.parse(e.claimed_until) <= this.relogio);
    if (!devida) return [];
    e.claimed_until = new Date(this.relogio + leaseSeconds * 1000).toISOString();
    return [{ ...e }];
  }
  async loadEnrollmentById(orgId: string, id: string): Promise<EnrollmentRow | null> {
    return orgId === this.inscricao.organization_id && id === this.inscricao.id ? { ...this.inscricao } : null;
  }
  async loadFlowGraph(org_Id: string, versionId: string) {
    return versionId === VERSION ? GRAPH : null;
  }
  async loadLeadFacts() {
    return { lead_stage: null, tags: [], contact_name: null, custom_fields: {} };
  }
  async loadLastInboundBody() {
    return null;
  }
  async loadEnrollmentEvents(): Promise<EnrollmentEventRef[]> {
    return this.eventos.map((e) => ({ ...e }));
  }
  async insertEnrollmentEvent(event: {
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<{ inserted: boolean }> {
    if (this.eventos.some((e) => e.idempotency_key === event.idempotency_key)) return { inserted: false };
    this.eventos.push({
      node_id: event.node_id,
      event_type: event.event_type,
      payload: event.payload,
      idempotency_key: event.idempotency_key,
      created_at: new Date(this.relogio).toISOString(),
    });
    return { inserted: true };
  }
  async updateEnrollment(idLocal: string, org_Id: string, patch: Partial<EnrollmentRow>): Promise<void> {
    Object.assign(this.inscricao, patch);
  }
  async loadFlowPointerName() {
    return PONTEIRO_DE_DEMONSTRACAO.name;
  }
  async insertDeadInboxItem(item: { body: string }): Promise<void> {
    throw new Error(`a demonstração morreu: ${item.body}`);
  }
  async persistirRespostaFollowup(): Promise<void> {
    throw new Error("a demonstração não grava resposta de cliente");
  }
  async loadConversationContactId() {
    return this.inscricao.contact_id;
  }
  async loadContactBlocked() {
    return false;
  }
  async loadLiveEnrollmentsForContact() {
    const e = this.inscricao;
    if (!["active", "waiting_reply", "paused_handoff"].includes(e.status)) return [];
    return [
      {
        id: e.id,
        status: e.status,
        current_node_id: e.current_node_id,
        steps_taken: e.steps_taken,
        pointer_id: e.pointer_id,
        handoff_policy: PONTEIRO_DE_DEMONSTRACAO.handoff_policy,
        trigger_config: PONTEIRO_DE_DEMONSTRACAO.trigger_config,
      },
    ];
  }
  async agoraNoBanco() {
    return new Date(this.relogio).toISOString();
  }
}


function registrationNewlyCreated(i: number, registration: InscricaoDeDemonstracao): EnrollmentRow {
  const start = registration.estado.started_at;
  return {
    id: idOfRegistration(i),
    organization_id: ORG,
    pointer_id: POINTER,
    version_id: VERSION,
    contact_id: idContact(i),
    conversation_id: null,
    current_node_id: GRAPH.nodes.find((n) => n.type === "trigger")!.id,
    status: "active",
    next_eval_at: start,
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 0,
    outcome: null,
    cancel_reason: null,
    started_at: start,
    completed_at: null,
    updated_at: start,
  };
}


async function reencenar(database: DatabaseInMemory, step: PassoDeDemonstracao): Promise<void> {
  database.relogio = Date.parse(step.created_at);
  const clock = () => new Date(database.relogio);
  const db: AdminClient = database;
  switch (step.origem) {
    case "motor":
      await runFollowupTick({ db, clock, enqueueJob: async (job) => void database.jobs.push(job) });
      return;
    case "envio": {
      const job = database.jobs.shift();
      expect(job, `"${step.event_type}": não há envio enfileirado para concluir`).toBeDefined();
      await completeTurnForEnrollment(database, ORG, database.inscricao.id, job!.payload.node_id, { kind: "sent" }, clock);
      return;
    }
    case "atendimento_humano":
      await applyReactivityEvent(database, clock, {
        id: EVENT_OF_SERVICE,
        organization_id: ORG,
        event_type: "ai.handoff_triggered",
        entity_kind: "conversation",
        entity_id: CONVERSATION,
        payload: { conversation_id: CONVERSATION },
        metadata: {},
        consumed_by: [],
        attempts: 0,
      });
      return;
  }
}

describe("re-enactment of demo entries with the engine", () => {
  for (const [i, registration] of ENROLLMENTS.entries()) {
    it(`"${registration.contato.nome}": the engine records the same track and reaches the same state`, async () => {
      const database = new DatabaseInMemory(registrationNewlyCreated(i, registration));
      const steps = registration.passos(database.inscricao.id);

      for (const [n, step] of steps.entries()) {
        const before = database.eventos.length;
        await reencenar(database, step);
        expect(database.eventos.length, `passo ${n + 1} (${step.event_type}): o motor não gravou nada neste instante`).toBe(
          before + 1,
        );
        const { origem: origin, ...recorded } = step;
        expect(database.eventos[before], `passo ${n + 1}: o motor gravaria outra coisa`).toEqual(recorded);
      }

      const e = database.inscricao;
      expect({
        status: e.status,
        current_node_id: e.current_node_id,
        steps_taken: e.steps_taken,
        next_eval_at: e.next_eval_at,
        outcome: e.outcome,
        started_at: e.started_at,
        updated_at: e.updated_at,
        completed_at: e.completed_at,
      }).toEqual(registration.estado);
      expect(database.jobs, "sobrou envio enfileirado sem conclusão").toEqual([]);
    });
  }

  it("the stuntman disapproves the old track (instrument control)", async () => {
    const registration = ENROLLMENTS[1]!;
    const database = new DatabaseInMemory(registrationNewlyCreated(1, registration));
    const start = Date.parse(registration.estado.started_at);
    await reencenar(database, {
      origem: "motor",
      node_id: "wait-1",
      event_type: "node_entered",
      payload: { node_type: "wait" },
      idempotency_key: "wait-1:0",
      created_at: new Date(start + 60_000).toISOString(),
    });
    expect(database.eventos[0]?.event_type).toBe("node_advanced");
    expect(database.eventos[0]?.event_type).not.toBe("node_entered");
  });
});
