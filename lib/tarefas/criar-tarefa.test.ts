import { describe, expect, it, vi } from "vitest";

import type { Db } from "@/lib/db";

import { enviarPushAoUsuario } from "@/lib/notifications/web_push";

import { criarTarefaInterna, interpolarTitulo } from "./criar-tarefa";
import { HREF_MINHAS_TAREFAS } from "./tipos";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
// Push de verdade gravaria em `web_push_subscriptions` no meio do teste.
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushAoUsuario: vi.fn(async () => undefined),
}));

describe("interpolarTitulo", () => {
  it("⭐ substitui os dois placeholders da proposta", () => {
    expect(
      interpolarTitulo("Call {{contact.name}} about {{lead.title}}", {
        lead: { id: "l1", title: "Renovação do contrato" },
        contact: { id: "c1", name: "Ana Souza" },
      }),
    ).toBe("Call Ana Souza about Renovação do contrato");
  });

  it("prefere name (o nome de cadastro) e cai para display_name (o pushName)", () => {
    // A ordem não é minha: é a de `nomeDoContato`, a mesma que o resto do
    // produto usa, e inverter aqui seria inverter em todo lugar.
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", {
        contact: { id: "c1", name: "Ana Souza", display_name: "Ana (Jurídico)" },
      }),
    ).toBe("Ligar para Ana Souza");
    // Sem nome de cadastro, sobra o `display_name` — nunca o identificador
    // técnico, que `nomeDoContato` descarta.
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", {
        contact: { id: "c1", name: "", display_name: "Ana (Jurídico)" },
      }),
    ).toBe("Ligar para Ana (Jurídico)");
    expect(
      interpolarTitulo("Ligar para {{contact.name}}", { contact: { id: "c1", name: "Ana" } }),
    ).toBe("Ligar para Ana");
  });

  it("placeholder sem dado fica À VISTA — não vira título em branco", () => {
    expect(interpolarTitulo("Ligar para {{contact.name}}", { contact: { id: "c1" } })).toBe(
      "Ligar para",
    );
    expect(interpolarTitulo("{{lead.title}}", { lead: { id: "l1", title: " " } })).toBe("");
  });

  it("texto sem placeholder passa adiante intacto", () => {
    expect(interpolarTitulo("Revisar proposta", {})).toBe("Revisar proposta");
  });
});

type Linha = Record<string, unknown>;

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const LEAD = "bbbbbbbb-0000-4000-8000-00000000000b";
const CONTATO = "cccccccc-0000-4000-8000-00000000000c";
const DONO = "99999999-0000-4000-8000-000000000009";
const TAREFA = "dddddddd-0000-4000-8000-00000000000d";

/** Colunas do INSERT de atividade, na ordem em que `atividade.ts` as vincula. */
const COLUNA = {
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

class BancoFalso implements Db {
  readonly escritas: Array<{ sql: string; parametros: readonly unknown[] }> = [];

  constructor(private readonly linhas: { lead?: Linha | null; contato?: Linha | null } = {}) {}

  async query<T>(sql: string, parametros: readonly unknown[] = []): Promise<T[]> {
    this.escritas.push({ sql, parametros });
    if (/^\s*insert into crm_tasks/im.test(sql)) return [{ id: TAREFA }] as T[];
    return [];
  }

  async queryOne<T>(sql: string, parametros: readonly unknown[] = []): Promise<T | null> {
    this.escritas.push({ sql, parametros });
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

function dbCom(): BancoFalso {
  return new BancoFalso({
    lead: {
      id: LEAD,
      title: "Renovação do contrato",
      contact_id: CONTATO,
      owner_user_id: DONO,
    },
    contato: { id: CONTATO, name: "Ana Souza", display_name: null },
  });
}

describe("a tarefa automática entra na linha do tempo do lead", () => {
  it("⭐ grava em crm_lead_activities com ator system — o mesmo laço da tarefa da tela", async () => {
    const db = dbCom();

    const resultado = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Ligar para {{contact.name}}",
      venceEmDias: 1,
      atribuirA: "dono_do_lead",
      prioridade: "high",
      leadId: LEAD,
      origem: "automation:regra-1",
    });

    expect(resultado.ok).toBe(true);
    const atividades = db.atividades();
    expect(
      atividades.map((p) => ({
        type: p[COLUNA.type],
        actor_kind: p[COLUNA.actor_kind],
        lead_id: p[COLUNA.lead_id],
        source_module: p[COLUNA.source_module],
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
      atividades[0]![COLUNA.performed_by_user_id],
      "quem criou foi a regra, não a pessoa que por acaso é a dona do negócio",
    ).toBeNull();
    expect(atividades[0]![COLUNA.source_id]).toBe(
      resultado.ok ? resultado.tarefa_id : "não deveria chegar aqui",
    );
    expect(atividades[0]![COLUNA.reason]).toBe("Ligar para Ana Souza");
    // A linha é da organização do PEDIDO — o mesmo filtro que a leitura usa.
    expect(atividades[0]![COLUNA.organization_id]).toBe(ORG);
  });

  it("tarefa solta (sem negócio) não escreve nada — a coluna lead_id é not null", async () => {
    const db = dbCom();

    const resultado = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Revisar os textos do agente",
      venceEmDias: 2,
      atribuirA: { usuario_id: DONO },
      prioridade: "low",
      contactId: CONTATO,
      origem: "followup:internal_task",
    });

    expect(resultado.ok).toBe(true);
    expect(db.atividades()).toEqual([]);
  });
});

describe("o push de tarefa criada", () => {
  it("o endereço do push é o que a página de Tarefas lê como 'Minhas'", () => {
    const url = new URL(HREF_MINHAS_TAREFAS, "http://x");
    expect(url.pathname).toBe("/app/tasks");
    expect(url.searchParams.get("assigned_to")).toBe("me");
  });

  it("abre as tarefas do responsável, não a lista da organização", async () => {
    await criarTarefaInterna(dbCom(), {
      organizationId: ORG,
      titulo: "Call back",
      venceEmDias: 1,
      atribuirA: { usuario_id: DONO },
      prioridade: "medium",
      origem: "automation:regra-1",
    });

    expect(vi.mocked(enviarPushAoUsuario)).toHaveBeenCalledWith(
      ORG,
      DONO,
      expect.objectContaining({ href: HREF_MINHAS_TAREFAS }),
    );
  });
});
