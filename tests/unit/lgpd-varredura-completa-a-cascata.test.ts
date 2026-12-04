import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MAX_CONTATOS_EXAMINADOS,
  MAX_CONTATOS_POR_VARREDURA,
  MENSAGEM_REDIGIDA,
  NOTA_REDIGIDA,
  SUFIXO_ANONIMIZADO,
  type ClienteDaCascata,
  completarRedacaoDoContato,
  houveRedacao,
  varrerRedacoesIncompletas,
} from "@/lib/lgpd/cascata";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));
const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));


let databaseCron: { cliente: ClienteDaCascata } | null = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const cascata = databaseCron?.cliente as unknown as { from: (t: string) => unknown };
    const draftsEmpty = () => {
      const q: Record<string, unknown> = {
        lt: () => q,
        select: () => q,
        order: () => q,
        limit: () => q,
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      };
      return { delete: () => q };
    };
    return {

      rpc: async () => ({ data: 0, error: null }),
      from: (t: string) => (t === "conversation_drafts" ? draftsEmpty() : cascata.from(t)),
    };
  },
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const CONTACT = "33333333-3333-4333-8333-333333333333";

interface Row {
  id: string;
  organization_id: string;
  contact_id?: string | null;
  title?: string | null;
  payload?: unknown;
  is_anonymized?: boolean;
  headline?: string;
  body?: string | null;
  tool_calls?: unknown;
  social_identity?: unknown;
  next_action?: string | null;
  qualification?: unknown;
  status?: string | null;
  next_eval_at?: string | null;
  claimed_until?: string | null;
  completed_at?: string | null;
  cancel_reason?: string | null;
  embedding?: unknown;
  media_derived_text?: string | null;
}

interface Write {
  tabela: string;
  patch: Record<string, unknown>;
  alvos: string[];
}

function database(rows: Row[]) {
  const writes: Write[] = [];

  const apply = (table: string, patch: Record<string, unknown>, alvos: Row[]) => {
    writes.push({ tabela: table, patch, alvos: alvos.map((l) => l.id) });
    for (const l of alvos) Object.assign(l, patch);
  };

  const customer = {
    from(table: string) {
      const match = (
        filters: Array<[string, unknown]>,
        inside: [string, string[]] | null,
        faixas: Array<[string, string]> = [],
        notNulos: string[] = [],
      ): Row[] =>
        rows.filter((l) => {
          if ((l.id.split(":")[0] ?? "") !== table) return false;
          for (const [col, val] of filters) {
            if ((l as unknown as Record<string, unknown>)[col] !== val) return false;
          }


          for (const [col, val] of faixas) {
            const current = (l as unknown as Record<string, string | undefined>)[col];
            if (current === undefined || !(current < val)) return false;
          }


          for (const col of notNulos) {
            const current = (l as unknown as Record<string, unknown>)[col];
            if (current === null || current === undefined) return false;
          }
          if (inside) {
            const [col, vals] = inside;
            const value = (l as unknown as Record<string, string | undefined>)[col];
            if (value === undefined || !vals.includes(value)) return false;
          }
          return true;
        });

      const construir = (
        modo: "select" | "update" | "delete",
        patch: Record<string, unknown>,
      ) => {
        const filters: Array<[string, unknown]> = [];
        const faixas: Array<[string, string]> = [];
        const notNulos: string[] = [];
        let inside: [string, string[]] | null = null;
        let ceiling: number | null = null;
        const q: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            filters.push([col, val]);
            return q;
          },
          lt: (col: string, val: string) => {
            faixas.push([col, val]);
            return q;
          },
          in: (col: string, vals: string[]) => {
            inside = [col, vals];
            return q;
          },
          not: (col: string) => {
            notNulos.push(col);
            return q;
          },
          select: () => q,
          order: () => q,
          limit: (n: number) => {
            ceiling = n;
            return q;
          },
          then: (r: (v: unknown) => unknown) => {
            let achadas = match(filters, inside, faixas, notNulos);
            if (ceiling !== null) achadas = achadas.slice(0, ceiling);
            if (modo === "update") {
              apply(table, patch, achadas);
              return Promise.resolve({ error: null }).then(r);
            }
            if (modo === "delete") {
              for (const target of achadas) {
                const i = rows.indexOf(target);
                if (i >= 0) rows.splice(i, 1);
              }
              return Promise.resolve({ data: achadas, error: null }).then(r);
            }
            return Promise.resolve({ data: achadas, error: null }).then(r);
          },
        };
        return q;
      };

      return {
        select: () => construir("select", {}),
        update: (patch: Record<string, unknown>) => construir("update", patch),
        delete: () => construir("delete", {}),
      };
    },
  } as unknown as ClienteDaCascata;

  return { cliente: customer, escritas: writes, linhas: rows };
}


function contactAnonymized(suffix = "a", org = ORG): Row {
  return { id: `contacts:${suffix}`, organization_id: org, is_anonymized: true };
}

let target: ReturnType<typeof database>;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scan: resumption happens without anyone clicking", () => {
  it("⭐ anonymized contact with pending lead and activity: scan completes both", async () => {
    target = database([
      contactAnonymized(),
      {
        id: "crm_leads:1",
        organization_id: ORG,
        contact_id: "contacts:a",
        title: "Orçamento de telhado para a casa",
      },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { texto: "PII" } },
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.examinados).toBe(1);
    expect(r.completados).toHaveLength(1);
    expect(r.completados[0]!.contactId).toBe("contacts:a");
    expect(r.completados[0]!.organizationId).toBe(ORG);
    expect(r.completados[0]!.resultado.leadsRedigidas).toEqual(["crm_leads:1"]);
    expect(r.completados[0]!.resultado.atividadesRedigidas).toBe(1);

    expect(target.linhas.find((l) => l.id === "crm_leads:1")!.title).toBe(
      `Orçamento de telhado${SUFIXO_ANONIMIZADO}`,
    );
    expect(target.linhas.find((l) => l.id === "crm_lead_activities:1")!.payload).toEqual({
      redacted: true,
    });
  });

  it("⭐ running the scan twice does not write anything the second time", async () => {
    target = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: "Orçamento de telhado para a casa" },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { texto: "PII" } },
    ]);

    await varrerRedacoesIncompletas(target.cliente);
    const tituloAfterOfFirst = target.linhas.find((l) => l.id === "crm_leads:1")!.title;
    const writesOfFirst = target.escritas.length;

    const second = await varrerRedacoesIncompletas(target.cliente);

    expect(second.completados, "a segunda passada achou trabalho onde não havia").toEqual([]);
    expect(
      target.escritas.length,
      "a segunda passada escreveu — num cron diário isso come o título um pedaço por dia",
    ).toBe(writesOfFirst);
    expect(target.linhas.find((l) => l.id === "crm_leads:1")!.title).toBe(tituloAfterOfFirst);


    expect(
      (tituloAfterOfFirst ?? "").match(/\(anonimizado\)/g),
      "o sufixo entrou duas vezes",
    ).toHaveLength(1);
  });

  it("NON-anonymized contact passes untouched — the scan does not anonymize anyone", async () => {
    target = database([
      { id: "contacts:vivo", organization_id: ORG, is_anonymized: false },
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:vivo", title: "Orçamento vivo" },
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.examinados).toBe(0);
    expect(target.escritas, "a varredura redigiu um contato que ninguém pediu para anonimizar").toEqual([]);
    expect(target.linhas.find((l) => l.id === "crm_leads:1")!.title).toBe("Orçamento vivo");
  });

  it("⭐ the lead from ANOTHER organization is not touched (cron runs with service role, without RLS)", async () => {
    target = database([
      contactAnonymized(),
      { id: "crm_leads:minha", organization_id: ORG, contact_id: "contacts:a", title: "Minha lead" },


      { id: "crm_leads:alheia", organization_id: OTHER_ORG, contact_id: "contacts:a", title: "Lead alheia" },
    ]);

    await varrerRedacoesIncompletas(target.cliente);

    expect(target.linhas.find((l) => l.id === "crm_leads:alheia")!.title).toBe("Lead alheia");
    expect(target.linhas.find((l) => l.id === "crm_leads:minha")!.title).toContain(SUFIXO_ANONIMIZADO);
  });

  it("⭐ the ceiling limits FIX, not reading — and the rest is achieved in the next round", async () => {
    const rows: Row[] = [];
    for (let i = 0; i < 5; i += 1) {
      rows.push(contactAnonymized(String(i)));
      rows.push({
        id: `crm_leads:${i}`,
        organization_id: ORG,
        contact_id: `contacts:${i}`,
        title: `Negócio ${i} com PII`,
      });
    }
    target = database(rows);

    const first = await varrerRedacoesIncompletas(target.cliente, 2);


    expect(first.examinados).toBe(5);
    expect(first.comResiduo).toBe(5);
    expect(first.completados).toHaveLength(2);


    expect(first.temResto).toBe(true);


    const seen = new Set(first.completados.map((c) => c.contactId));
    for (let round = 0; round < 3; round += 1) {
      const r = await varrerRedacoesIncompletas(target.cliente, 2);
      for (const c of r.completados) seen.add(c.contactId);
    }
    expect(
      seen.size,
      "o cron nunca alcançou os contatos além do teto — resíduo pendente para sempre",
    ).toBe(5);
    expect(target.linhas.filter((l) => l.title?.endsWith(SUFIXO_ANONIMIZADO))).toHaveLength(5);

    const last = await varrerRedacoesIncompletas(target.cliente, 2);
    expect(last.comResiduo, "sobrou resíduo depois de tudo consertado").toBe(0);
    expect(last.temResto).toBe(false);
    expect(MAX_CONTATOS_POR_VARREDURA).toBeGreaterThan(0);
  });

  it("error in SELECT does not become silent empty scan", async () => {
    const customer = {
      from: () => ({
        select: () => ({
          eq: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "sem permissão" } }) }),
        }),
      }),
    } as unknown as ClienteDaCascata;
    expect(MAX_CONTATOS_EXAMINADOS).toBeGreaterThan(MAX_CONTATOS_POR_VARREDURA);

    const r = await varrerRedacoesIncompletas(customer);

    expect(r.completados).toEqual([]);
    expect(r.falhas.join(" "), "a falha sumiu — 'nada a fazer' e 'não consegui olhar' viraram a mesma coisa").toContain(
      "sem permissão",
    );
  });
});

describe("the unity that the two mouths share", () => {
  it("There wasRedacao distinguishes work done from nothing to do", () => {
    const empty: Parameters<typeof houveRedacao>[0] = {
      leadsRedigidas: [],
      atividadesRedigidas: 0,
      memoriasRedigidas: 0,
      runsRedigidas: 0,
      estadosRedigidos: 0,
      socialIdentidadeRedigida: false,
      transcricoesRedigidas: 0,
      tabelas: [],
      falhas: [],
    };
    expect(houveRedacao(empty)).toBe(false);
    expect(houveRedacao({ ...empty, leadsRedigidas: ["x"] })).toBe(true);
    expect(houveRedacao({ ...empty, atividadesRedigidas: 1 })).toBe(true);
    expect(houveRedacao({ ...empty, memoriasRedigidas: 1 })).toBe(true);
    expect(houveRedacao({ ...empty, runsRedigidas: 1 })).toBe(true);
    expect(houveRedacao({ ...empty, estadosRedigidos: 1 })).toBe(true);
    expect(houveRedacao({ ...empty, socialIdentidadeRedigida: true })).toBe(true);
    expect(houveRedacao({ ...empty, transcricoesRedigidas: 1 })).toBe(true);
  });

  it("⭐ `tabelas` only lists what was played — not the literal three", async () => {
    target = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: `Já feita${SUFIXO_ANONIMIZADO}` },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { redacted: true } },
    ]);

    const r = await completarRedacaoDoContato(target.cliente, { id: "contacts:a", organizationId: ORG });

    expect(r.tabelas, "afirmou ter redigido tabelas que não tocou").toEqual([]);
    expect(target.escritas).toEqual([]);
  });

  it("⭐ AI legacy is written along with leads/activities (#1957)", async () => {
    target = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: `Ok${SUFIXO_ANONIMIZADO}` },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { redacted: true } },
      { id: "lead_notes:1", organization_id: ORG, contact_id: "contacts:a", headline: "Lembrete: maria pediu orçamento", body: "Falou com o João sobre o telhado" },
      { id: "ai_agent_runs:1", organization_id: ORG, contact_id: "contacts:a", tool_calls: [{ tool_name: "crm_buscar_contato", args: { termo: "Maria Souza" } }] },
      { id: "lead_state:1", organization_id: ORG, contact_id: "contacts:a", next_action: "Ligar para Maria", qualification: { nome: "Maria" } },
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.completados).toHaveLength(1);
    const result = r.completados[0]!.resultado;
    expect(result.memoriasRedigidas).toBe(1);
    expect(result.runsRedigidas).toBe(1);
    expect(result.estadosRedigidos).toBe(1);

    expect(result.socialIdentidadeRedigida).toBe(false);


    expect(target.linhas.find((l) => l.id === "lead_notes:1")!.headline).toBe(NOTA_REDIGIDA);
    expect(target.linhas.find((l) => l.id === "lead_notes:1")!.body).toBe(NOTA_REDIGIDA);
    expect(target.linhas.find((l) => l.id === "ai_agent_runs:1")!.tool_calls).toEqual([
      { tool_name: "crm_buscar_contato", redacted: true, tool_calls: [] },
    ]);
    expect(target.linhas.find((l) => l.id === "lead_state:1")!.next_action).toBeNull();
    expect(target.linhas.find((l) => l.id === "lead_state:1")!.qualification).toEqual({});
  });

  it("⭐ contact with only residual social identity is achieved (#1957)", async () => {


    target = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: `Ok${SUFIXO_ANONIMIZADO}` },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { redacted: true } },
      { id: "contacts:a", organization_id: ORG, is_anonymized: true, social_identity: { instagram: "@maria" } },
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.completados).toHaveLength(1);
    expect(r.completados[0]!.resultado.socialIdentidadeRedigida).toBe(true);

    for (const row of target.linhas.filter((l) => l.id === "contacts:a")) {
      expect(row.social_identity).toBeNull();
    }
  });

  it("⭐ the second pass does not redact new sources more than once (#1957)", async () => {
    target = database([
      contactAnonymized(),
      { id: "lead_notes:1", organization_id: ORG, contact_id: "contacts:a", headline: "nome", body: "telefone" },
      { id: "ai_agent_runs:1", organization_id: ORG, contact_id: "contacts:a", tool_calls: [{ tool_name: "x", args: { a: 1 } }] },
      { id: "lead_state:1", organization_id: ORG, contact_id: "contacts:a", next_action: "ação", qualification: { q: 1 } },
    ]);

    await varrerRedacoesIncompletas(target.cliente);
    const writesOfFirst = target.escritas.length;

    const second = await varrerRedacoesIncompletas(target.cliente);

    expect(second.completados, "a segunda passada redigiu de novo o que já estava redigido").toEqual([]);
    expect(target.escritas.length, "rescreveu as fontes novas na segunda passada").toBe(writesOfFirst);
  });

  it("⭐ redacted tool_calls keeps WHICH tools ran and deletes what the person said (#1957)", async () => {
    target = database([
      contactAnonymized(),
      {
        id: "ai_agent_runs:1",
        organization_id: ORG,
        contact_id: "contacts:a",
        tool_calls: [
          {
            step: 0,
            text: "Oi Maria, vou buscar seu pedido",
            finish_reason: "tool-calls",
            tokens_in: 10,
            tokens_out: 5,
            tool_calls: [
              { tool_name: "crm_buscar_contato", args: { termo: "Maria Souza" }, result: { telefone: "5511999999999" } },
            ],
          },
          { step: 1, text: "Pronto, Maria", tool_calls: [] },
        ],
      },
    ]);

    await varrerRedacoesIncompletas(target.cliente);

    const run = target.linhas.find((l) => l.id === "ai_agent_runs:1")!;
    expect(run.tool_calls).toEqual([
      { step: 0, redacted: true, tool_calls: [{ tool_name: "crm_buscar_contato" }] },
      { step: 1, redacted: true, tool_calls: [] },
    ]);
    expect(JSON.stringify(run.tool_calls), "sobrou texto da pessoa no registro da run").not.toMatch(/Maria|5511/);
  });

  it("⭐ run with empty tool_calls from birth is not rewritten (#1957)", async () => {
    target = database([
      contactAnonymized(),
      { id: "lead_notes:1", organization_id: ORG, contact_id: "contacts:a", headline: "x", body: "y" },
      { id: "ai_agent_runs:1", organization_id: ORG, contact_id: "contacts:a", tool_calls: [] },
    ]);

    await varrerRedacoesIncompletas(target.cliente);
    const run = target.linhas.find((l) => l.id === "ai_agent_runs:1")!;
    expect(run.tool_calls, "reescreveu uma run que nunca teve argumentos").toEqual([]);
  });
});

describe("the media transcript comes out together (0497, screening of #1988)", () => {
  const audio = (suffix: string, over: Partial<Row> = {}): Row => ({
    id: `messages:${suffix}`,
    organization_id: ORG,
    contact_id: "contacts:a",
    body: MENSAGEM_REDIGIDA,
    media_derived_text: "oi, aqui é a Maria, meu CPF é 123",
    ...over,
  });

  it("⭐ anonymized message that saved the transcript: scan erases", async () => {
    target = database([contactAnonymized(), audio("1")]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.completados).toHaveLength(1);
    expect(r.completados[0]!.resultado.transcricoesRedigidas).toBe(1);
    expect(r.completados[0]!.resultado.tabelas).toContain("messages:media_derived_text");
    expect(target.linhas.find((l) => l.id === "messages:1")!.media_derived_text).toBeNull();
  });

  it("⭐ saves those who wrote again, the neighbor and the other organization", async () => {
    target = database([
      contactAnonymized(),

      audio("nova", { body: null, media_derived_text: "voltei, quero o orçamento" }),

      audio("vizinho", { contact_id: "contacts:b" }),

      audio("outra-org", { organization_id: OTHER_ORG }),
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.completados).toEqual([]);
    expect(target.linhas.find((l) => l.id === "messages:nova")!.media_derived_text).toBe("voltei, quero o orçamento");
    expect(target.linhas.find((l) => l.id === "messages:vizinho")!.media_derived_text).not.toBeNull();
    expect(target.linhas.find((l) => l.id === "messages:outra-org")!.media_derived_text).not.toBeNull();
  });

  it("⭐ idempotent: the second pass does not write anything", async () => {
    target = database([contactAnonymized(), audio("1"), audio("2")]);

    const first = await varrerRedacoesIncompletas(target.cliente);
    expect(first.completados[0]!.resultado.transcricoesRedigidas).toBe(2);
    const writes = target.escritas.length;

    const second = await varrerRedacoesIncompletas(target.cliente);

    expect(second.completados).toEqual([]);
    expect(target.escritas.length).toBe(writes);
  });

  it("the route (completeRedacaoDoContato) is deleted by the same step", async () => {
    target = database([contactAnonymized(), audio("1")]);

    const r = await completarRedacaoDoContato(target.cliente, { id: "contacts:a", organizationId: ORG });

    expect(r.transcricoesRedigidas).toBe(1);
    expect(houveRedacao(r)).toBe(true);
    expect(target.linhas.find((l) => l.id === "messages:1")!.media_derived_text).toBeNull();
  });
});

describe("the feedback loop: the sweep leaves a trace upon contact", () => {
  function requestAuthorized() {
    return { headers: new Headers({ authorization: "Bearer segredo" }) } as never;
  }

  beforeEach(() => {
    auditou.mockClear();
  });

  it("⭐ cron completes the cascade and audits IN the contact's ORG, not in a global line", async () => {
    const b = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: "Orçamento com PII" },
    ]);
    databaseCron = b;

    const { GET } = await import("@/app/api/v1/cron/data-retention/route");
    const answer = await GET(requestAuthorized());
    const body = (await answer.json()) as { data: Record<string, unknown> };

    expect(answer.status).toBe(200);
    expect(body.data.anonimizacoes_completadas).toBe(1);
    const rows = auditou.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const catchup = rows.find((l) => l.action === "lgpd.anonymize_catchup");
    expect(catchup, "a varredura consertou e não deixou rastro nenhum").toBeDefined();
    expect(catchup!.organizationId).toBe(ORG);
    expect(catchup!.resourceId).toBe("contacts:a");
    expect(catchup!.metadata).toMatchObject({
      origem: "cron.data-retention",
      redacted_tables: ["crm_leads"],
    });
  });

  it("⭐ round without residue DOES NOT audit — cron that grumbles is the defect that pruning exists not to be", async () => {
    databaseCron = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: "contacts:a", title: `Feita${SUFIXO_ANONIMIZADO}` },
      { id: "crm_lead_activities:1", organization_id: ORG, contact_id: "contacts:a", payload: { redacted: true } },
    ]);

    const { GET } = await import("@/app/api/v1/cron/data-retention/route");
    await GET(requestAuthorized());

    expect(auditou, "auditou uma varredura que não fez nada").not.toHaveBeenCalled();
  });
});

describe("sweeping does not bring pruning down with it", () => {
  function requestAuthorized() {
    return { headers: new Headers({ authorization: "Bearer segredo" }) } as never;
  }

  it("⭐ scan that EXPLODES does not cause cron to audit pruning as failure", async () => {
    auditou.mockClear();
    databaseCron = {
      cliente: {
        from: () => {
          throw new Error("função ausente neste clone");
        },
      } as unknown as ClienteDaCascata,
    };

    const { GET } = await import("@/app/api/v1/cron/data-retention/route");
    const answer = await GET(requestAuthorized());

    expect(answer.status, "a poda foi reportada como falha por causa da varredura").toBe(200);
    const actions = auditou.mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(actions).not.toContain("retention.sweep_run");
  });
});
