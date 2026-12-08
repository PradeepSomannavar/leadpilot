import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
import { dataSubjectCopy } from "@/lib/lgpd/copia-do-titular";
import { collectExportData } from "@/lib/lgpd/export-collector";

type Row = Record<string, unknown>;
const ORG = "tenant-a",
  OTHER_ORG = "tenant-b",
  CONTACT = "contact-a",
  OTHER_CONTACT = "contact-b";
const request = {
  organizationId: ORG,
  requestId: "export-ai-memoria",
  contactId: CONTACT,
  externalCustomerId: null,
};
let rows: Record<string, Row[]>;
const reads: { table: string; columns: string; range: [number, number] }[] = [];

class ReadQuery {
  columns = "";
  filters: [string, unknown][] = [];
  inFilters: [string, unknown[]][] = [];
  page: [number, number] = [0, 1000];
  constructor(readonly table: string) {}
  select(columns: string) {
    this.columns = columns;
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push([key, value]);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.inFilters.push([key, values]);
    return this;
  }
  order() {
    return this;
  }
  limit(limit: number) {
    this.page = [0, limit - 1];
    return this;
  }
  range(from: number, to: number) {
    this.page = [from, to];
    return this;
  }
  or() {
    return this;
  }
  async maybeSingle() {
    const result = await this.execute();
    return { ...result, data: result.data?.[0] ?? null };
  }
  then(resolve: (result: unknown) => unknown, reject?: (error: unknown) => unknown) {
    return this.execute().then(resolve, reject);
  }
  async execute() {
    reads.push({ table: this.table, columns: this.columns, range: this.page });
    const data = (rows[this.table] ?? [])
      .filter((row) => this.filters.every(([key, value]) => row[key] === value))
      .filter((row) => this.inFilters.every(([key, values]) => values.includes(row[key])))
      .slice(this.page[0], this.page[1] + 1)
      .map((row) =>
        Object.fromEntries(
          this.columns
            .split(",")
            .map((column) => column.trim())
            .map((column) => [column, row[column]]),
        ),
      );
    return { data, error: null };
  }
}

function note(
  id: string,
  organization_id: string,
  contact_id: string,
  headline: string,
  body: string,
): Row {
  return {
    id,
    organization_id,
    contact_id,
    headline,
    body,
    created_at: "2026-09-15T00:00:00Z",
    updated_at: "2026-09-16T00:00:00Z",
  };
}

function run(
  id: string,
  organization_id: string,
  contact_id: string,
  toolCalls: unknown,
): Row {
  return {
    id,
    organization_id,
    contact_id,
    tool_calls: toolCalls,
    created_at: "2026-09-15T00:00:00Z",
  };
}

function state(
  id: string,
  organization_id: string,
  contact_id: string,
  nextAction: string | null,
  qualification: unknown,
): Row {
  return {
    id,
    organization_id,
    contact_id,
    next_action: nextAction,
    qualification,
    updated_at: "2026-09-16T00:00:00Z",
  };
}

const TEXTS_DO_TITULAR = [
  "Joana Teste quer trocar para o plano premium",
  "lembre de ligar segunda as 10h",
];
const TEXT_ALHEIO = "conteudo de outro contato";
// The `result` of `crm_search_contacts` brings OTHER contacts (lib/mcp/tools/contacts.ts).
const PHONE_OF_THIRD = "+5511988887777";
const EMAIL_OF_THIRD = "outra@exemplo.com";
const TEXT_TEMPLATE = "achei a Maria Terceira no cadastro";
const TEXT_OTHER_TENANT = "conteudo de outro tenant";

beforeEach(() => {
  reads.length = 0;
  rows = {
    organizations: [
      { id: ORG, legal_name: "Empresa Teste", display_name: "Test", dpo_email: null },
    ],
    contacts: [
      {
        id: CONTACT,
        organization_id: ORG,
        name: "Joana Teste",
        phone_number: "+551****0000",
        created_at: "2026-09-15T00:00:00Z",
      },
    ],
    lead_notes: [
      note("nota-mine", ORG, CONTACT, TEXTS_DO_TITULAR[0]!, TEXTS_DO_TITULAR[1]!),
      note("nota-other-contact", ORG, OTHER_CONTACT, TEXT_ALHEIO, TEXT_ALHEIO),
      note("nota-other-tenant", OTHER_ORG, CONTACT, TEXT_OTHER_TENANT, TEXT_OTHER_TENANT),
    ],
    ai_agent_runs: [


      run("run-mine", ORG, CONTACT, [
        {
          step: 0,
          text: TEXT_TEMPLATE,
          finish_reason: "tool-calls",
          tokens_in: 900,
          tokens_out: 40,
          tool_calls: [
            {
              tool_name: "add_note",
              args: { text: TEXTS_DO_TITULAR[0], nome: "Joana Teste" },
              result: { ok: true },
            },
            {
              tool_name: "crm_search_contacts",
              args: { query: "Joana Teste" },
              result: {
                contacts: [
                  { id: OTHER_CONTACT, name: "Maria Terceira", phone: PHONE_OF_THIRD, email: EMAIL_OF_THIRD },
                ],
              },
            },
          ],
        },
      ]),
      run("run-other-contact", ORG, OTHER_CONTACT, [
        { step: 0, tool_calls: [{ tool_name: "internal", args: { text: TEXT_ALHEIO } }] },
      ]),
      run("run-other-tenant", OTHER_ORG, CONTACT, [
        { step: 0, tool_calls: [{ tool_name: "internal", args: { text: TEXT_OTHER_TENANT } }] },
      ]),
    ],
    lead_state: [
      state("estado-mine", ORG, CONTACT, "ligar segunda", { nivel: "quente", interesse: "premium" }),
      state("estado-other-contact", ORG, OTHER_CONTACT, TEXT_ALHEIO, { nivel: "frio" }),
      state("estado-other-tenant", OTHER_ORG, CONTACT, TEXT_OTHER_TENANT, { nivel: "medio" }),
    ],
  };
  mock.admin.mockReturnValue({ from: (table: string) => new ReadQuery(table) });
});

describe("LGPD: export of the holder brings the AI memory and the status of the lead", () => {
  it("lead_notes delivers headline+body from the holder, without other contact or another tenant", async () => {
    const payload = await collectExportData(request);
    expect(payload.lead_notes?.map((n) => n.id)).toEqual(["nota-mine"]);
    expect(payload.lead_notes![0]).toEqual(
      expect.objectContaining({
        headline: TEXTS_DO_TITULAR[0],
        body: TEXTS_DO_TITULAR[1],
      }),
    );
    expect(JSON.stringify(payload.lead_notes)).toContain(TEXTS_DO_TITULAR[0]!);
    expect(JSON.stringify(payload.lead_notes)).not.toMatch(
      new RegExp(`${TEXT_ALHEIO}|${TEXT_OTHER_TENANT}`),
    );
    expect(reads.filter((read) => read.table === "lead_notes")).toHaveLength(1);
  });


  it("ai_agent_runs collects the holder's tool_calls arguments, filtered by org and contact", async () => {
    const payload = await collectExportData(request);
    expect(payload.ai_agent_runs?.map((r) => r.id)).toEqual(["run-mine"]);
    expect(JSON.stringify(payload.ai_agent_runs)).toContain(TEXTS_DO_TITULAR[0]!);
    expect(JSON.stringify(payload.ai_agent_runs)).not.toMatch(
      new RegExp(`${TEXT_ALHEIO}|${TEXT_OTHER_TENANT}|internal`),
    );
    expect(reads.filter((read) => read.table === "ai_agent_runs")).toHaveLength(1);
  });

  it("ai_agent_runs DOES NOT deliver the results of the tools or the model text (third party data)", async () => {
    const payload = await collectExportData(request);
    expect(payload.ai_agent_runs![0]!.tool_calls).toEqual([
      {
        step: 0,
        tool_calls: [
          { tool_name: "add_note", args: { text: TEXTS_DO_TITULAR[0], nome: "Joana Teste" } },
          { tool_name: "crm_search_contacts", args: { query: "Joana Teste" } },
        ],
      },
    ]);
    const json = JSON.stringify(payload);
    expect(json).not.toContain(PHONE_OF_THIRD);
    expect(json).not.toContain(EMAIL_OF_THIRD);
    expect(json).not.toContain(TEXT_TEMPLATE);
  });

  it("run already written by the cascade comes out as is: just the name of the tools", async () => {
    const redacted = [{ step: 0, redacted: true, tool_calls: [{ tool_name: "crm_search_contacts" }] }];
    rows.ai_agent_runs = [run("run-redigida", ORG, CONTACT, redacted)];
    const payload = await collectExportData(request);
    expect(payload.ai_agent_runs).toEqual([
      expect.objectContaining({ id: "run-redigida", tool_calls: redacted }),
    ]);
  });

  it("lead_state delivers next_action and qualification of the holder, filtered by org and contact", async () => {
    const payload = await collectExportData(request);
    expect(payload.lead_state?.map((s) => s.id)).toEqual(["estado-mine"]);
    expect(payload.lead_state![0]).toEqual(
      expect.objectContaining({
        next_action: "ligar segunda",
        qualification: { nivel: "quente", interesse: "premium" },
      }),
    );
    expect(JSON.stringify(payload.lead_state)).not.toMatch(
      new RegExp(`${TEXT_ALHEIO}|${TEXT_OTHER_TENANT}`),
    );
    expect(reads.filter((read) => read.table === "lead_state")).toHaveLength(1);
  });

  it("the planted texts appear in the generated file (JSON that the worker uploads)", async () => {
    const payload = await collectExportData(request);

    const json = JSON.stringify(dataSubjectCopy(payload, "BR"));
    expect(json).toContain(TEXTS_DO_TITULAR[0]!);
    expect(json).toContain(TEXTS_DO_TITULAR[1]!);
    expect(json).toContain('"next_action":"ligar segunda"');
    expect(json).toContain("premium");
    expect(json).not.toMatch(new RegExp(`${TEXT_ALHEIO}|${TEXT_OTHER_TENANT}`));
  });

  it("without owner keeps the three sections empty and does not consult personal records", async () => {
    const payload = await collectExportData({ ...request, contactId: null });
    expect(payload.lead_notes).toEqual([]);
    expect(payload.ai_agent_runs).toEqual([]);
    expect(payload.lead_state).toEqual([]);
    expect(reads.map((read) => read.table)).toEqual(["organizations"]);
  });
});