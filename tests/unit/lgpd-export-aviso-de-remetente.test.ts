import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database.types";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
import { collectExportData } from "@/lib/lgpd/export-collector";
import { partesDoArquivoDoTitular } from "@/lib/lgpd/copia-do-titular";
import { REF_REMETENTE_LEMBRETE } from "@/lib/agenda/aviso-de-remetente";

type Tables = Database["public"]["Tables"];
type Rows = { [T in keyof Tables]?: Partial<Tables[T]["Row"]>[] };

const ORG = "org-a";
const TITULAR = "contato-titular";
const NEIGHBOR = "contato-vizinho";
const request = { organizationId: ORG, requestId: "export-1", contactId: TITULAR, externalCustomerId: null };
let tables: Map<string, Record<string, unknown>[]>;

function seed(rows: Rows) {
  tables = new Map(Object.entries(rows));
}

class ReadQuery {
  columns = "";
  eqs: [string, unknown][] = [];
  ins: [string, unknown[]][] = [];
  page: [number, number] = [0, 100000];
  constructor(readonly table: string) {}
  select(columns: string) {
    this.columns = columns;
    return this;
  }
  eq(key: string, value: unknown) {
    this.eqs.push([key, value]);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.ins.push([key, values]);
    return this;
  }
  order() {
    return this;
  }
  or() {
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
  async maybeSingle() {
    const result = await this.execute();
    return { ...result, data: result.data[0] ?? null };
  }
  then(resolve: (result: unknown) => unknown, reject?: (error: unknown) => unknown) {
    return this.execute().then(resolve, reject);
  }
  async execute() {
    const data = (tables.get(this.table) ?? [])
      .filter((row) => this.eqs.every(([key, value]) => row[key] === value))
      .filter((row) => this.ins.every(([key, values]) => values.includes(row[key])))
      .slice(this.page[0], this.page[1] + 1)
      .map((row) =>
        Object.fromEntries(
          this.columns.split(",").map((c) => c.trim()).map((c) => [c, row[c]]),
        ),
      );
    return { data, error: null };
  }
}

function notice(id: string, commitment: string, body: string) {
  return {
    id,
    organization_id: ORG,
    kind: "other",
    ref_kind: REF_REMETENTE_LEMBRETE,
    ref_id: commitment,
    title: "Lembrete aguardando definição do canal",
    body,
    status: "open",
    created_at: "2026-10-09T10:00:00Z",
    resolved_at: null,
  };
}

beforeEach(() => {
  seed({
    organizations: [{ id: ORG, legal_name: "Clínica Teste", display_name: "Test", dpo_email: null }],
    contacts: [
      { id: TITULAR, organization_id: ORG, name: "Data subject", created_at: "2026-09-15T00:00:00Z" },
      { id: NEIGHBOR, organization_id: ORG, name: "Vizinho", created_at: "2026-09-15T00:00:00Z" },
    ],
    calendar_appointments: [
      { id: "compromisso-titular", organization_id: ORG, contact_id: TITULAR },
      { id: "compromisso-vizinho", organization_id: ORG, contact_id: NEIGHBOR },
    ],
    agent_inbox_items: [
      notice("aviso-titular", "compromisso-titular", "REMETENTE-DO-TITULAR"),
      notice("aviso-vizinho", "compromisso-vizinho", "REMETENTE-DO-VIZINHO"),
    ],
  });
  mock.admin.mockReturnValue({ from: (table: string) => new ReadQuery(table) });
});

describe("LGPD: reminder sender notice in export (#2669)", () => {
  it("the holder's appointment notice goes into appointment_notices", async () => {
    const data = await collectExportData(request);
    expect(data.appointment_notices).toEqual([
      expect.objectContaining({ id: "aviso-titular", ref_id: "compromisso-titular", body: "REMETENTE-DO-TITULAR" }),
    ]);
  });

  it("notice of another contact's appointment does not enter", async () => {
    const data = await collectExportData(request);
    expect(JSON.stringify(data)).not.toContain("REMETENTE-DO-VIZINHO");
  });

  it("the holder's data.json does not take appointment_notices", async () => {
    const data = await collectExportData(request);
    const file = [...partesDoArquivoDoTitular(data, "BR")].join("");
    expect(file).not.toContain("appointment_notices");
    expect(file).not.toContain("REMETENTE-DO-TITULAR");
  });
});
