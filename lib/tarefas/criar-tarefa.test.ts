import { describe, expect, it, vi } from "vitest";

import type { Db } from "@/lib/db";

import { enviarPushAoUsuario } from "@/lib/notifications/web_push";

import { criarTarefaInterna, interpolarTitulo } from "./criar-tarefa";
import { HREF_MINHAS_TAREFAS } from "./tipos";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushAoUsuario: vi.fn(async () => undefined),
}));

describe("Interpolate title", () => {
  it("⭐ Replaces both proposal placeholders", () => {
    expect(
      interpolarTitulo("Call {{contact.name}} about {{lead.title}}", {
        lead: { id: "l1", title: "Renovação do contrato" },
        contact: { id: "c1", name: "Ana Souza" },
      }),
    ).toBe("Call Ana Souza about Renovação do contrato");
  });

  it("Prefers registration name and falls back to display_name pushName", () => {
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", {
        contact: { id: "c1", name: "Ana Souza", display_name: "Ana (Jurídico)" },
      }),
    ).toBe("Ligar para Ana Souza");
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", {
        contact: { id: "c1", name: "", display_name: "Ana (Jurídico)" },
      }),
    ).toBe("Ligar para Ana (Jurídico)");
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", { contact: { id: "c1", name: "Ana" } }),
    ).toBe("Ligar para Ana");
  });

  it("Placeholders without data remain VISIBLE instead of blanking the title", () => {
    expect(interpolarTitulo("Ligar para {{contact.name}}", { contact: { id: "c1" } })).toBe(
      "Ligar para",
    );
    expect(interpolarTitulo("{{lead.title}}", { lead: { id: "l1", title: " " } })).toBe("");
  });

  it("Text without placeholders passes through unchanged", () => {
    expect(interpolarTitulo("Revisar proposta", {})).toBe("Revisar proposta");
  });
});

type Row = Record<string, unknown>;

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const LEAD = "bbbbbbbb-0000-4000-8000-00000000000b";
const CONTACT = "cccccccc-0000-4000-8000-00000000000c";
const OWNER = "99999999-0000-4000-8000-000000000009";
const TASK = "dddddddd-0000-4000-8000-00000000000d";

const COLUMN = {
  organization_id: 0,
  lead_id: 1,
  contact_id: 2,
  type: 3,
  source_module: 4,
  source_id: 5,
  actor_kind: 6,
  performed_by_user_id: 8,
  reason: 9,
  payload: 11,
} as const;

class DatabaseFake implements Db {
  readonly escritas: Array<{ sql: string; parametros: readonly unknown[] }> = [];

  constructor(private readonly linhas: { lead?: Row | null; contato?: Row | null } = {}) {}

  async query<T>(sql: string, parameters: readonly unknown[] = []): Promise<T[]> {
    this.escritas.push({ sql, parametros: parameters });
    if (/^\s*insert into crm_tasks/im.test(sql)) return [{ id: TASK }] as T[];
    return [];
  }

  async queryOne<T>(sql: string, parametersLocal: readonly unknown[] = []): Promise<T | null> {
    this.escritas.push({ sql, parametros: parametersLocal });
    if (sql.includes("from crm_leads")) return (this.linhas.lead ?? null) as T | null;
    if (sql.includes("from contacts")) return (this.linhas.contato ?? null) as T | null;
    return null;
  }

  atividades(): Array<readonly unknown[]> {
    return this.escritas
      .filter((e) => e.sql.includes("crm_lead_activities"))
      .map((e) => e.parametros);
  }
}

function dbWith(): DatabaseFake {
  return new DatabaseFake({
    lead: {
      id: LEAD,
      title: "Renovação do contrato",
      contact_id: CONTACT,
      owner_user_id: OWNER,
    },
    contato: { id: CONTACT, name: "Ana Souza", display_name: null },
  });
}

describe("Automatic tasks enter the lead timeline", () => {
  it("⭐ Writes crm_lead_activities with system actor like screen-created tasks", async () => {
    const db = dbWith();

    const result = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Ligar para {{contact.name}}",
      venceEmDias: 1,
      atribuirA: "dono_do_lead",
      prioridade: "high",
      leadId: LEAD,
      origem: "automation:regra-1",
    });

    expect(result.ok).toBe(true);
    const activities = db.atividades();
    expect(
      activities.map((p) => ({
        type: p[COLUMN.type],
        actor_kind: p[COLUMN.actor_kind],
        lead_id: p[COLUMN.lead_id],
        source_module: p[COLUMN.source_module],
      })),
      "a tarefa nasce em crm_tasks e some da linha do tempo: o card do negócio fica parado sem sinal de que o sistema marcou um retorno",
    ).toEqual([
      {
        type: "task_created",
        actor_kind: "system",
        lead_id: LEAD,
        source_module: "tarefas",
      },
    ]);
    expect(
      activities[0]![COLUMN.performed_by_user_id],
      "quem criou foi a regra, não a pessoa que por acaso é a dona do negócio",
    ).toBeNull();
    expect(activities[0]![COLUMN.source_id]).toBe(
      result.ok ? result.tarefa_id : "não deveria chegar aqui",
    );
    expect(activities[0]![COLUMN.reason]).toBe("Ligar para Ana Souza");
    expect(activities[0]![COLUMN.organization_id]).toBe(ORG);
  });

  it("A standalone task without a deal writes nothing because lead_id is not null", async () => {
    const db = dbWith();

    const resultLocal = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Revisar os textos do agente",
      venceEmDias: 2,
      atribuirA: { usuario_id: OWNER },
      prioridade: "low",
      contactId: CONTACT,
      origem: "followup:internal_task",
    });

    expect(resultLocal.ok).toBe(true);
    expect(db.atividades()).toEqual([]);
  });
});

describe("Task-created push", () => {
  it("Push URL selects the task page's My view", () => {
    const url = new URL(HREF_MINHAS_TAREFAS, "http://x");
    expect(url.pathname).toBe("/app/tasks");
    expect(url.searchParams.get("assigned_to")).toBe("me");
  });

  it("Opens the owner's tasks rather than the organization list", async () => {
    await criarTarefaInterna(dbWith(), {
      organizationId: ORG,
      titulo: "Call back",
      venceEmDias: 1,
      atribuirA: { usuario_id: OWNER },
      prioridade: "medium",
      origem: "automation:regra-1",
    });

    expect(vi.mocked(enviarPushAoUsuario)).toHaveBeenCalledWith(
      ORG,
      OWNER,
      expect.objectContaining({ href: HREF_MINHAS_TAREFAS }),
    );
  });
});
