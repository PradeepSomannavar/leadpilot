import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));

import { collectExportData } from "@/lib/lgpd/export-collector";
import { dataSubjectCopy } from "@/lib/lgpd/copia-do-titular";

type Row = Record<string, unknown>;
const ORG = "org-a", CONTACT = "contato-a";
const TABLE = "meta_ctwa_click_dispatches";
const order = { organizationId: ORG, requestId: "pedido-sintetico", contactId: CONTACT, externalCustomerId: null };
let rows: Record<string, Row[]>;
let failure: { message: string } | null;
let failuresByTable: Record<string, { code: string; message: string }>;
const readings: Array<{ tabela: string; colunas: string; ordem: string; faixa: [number, number]; filtros: Array<[string, unknown]>; incluidos: Array<[string, unknown[]]> }> = [];


class Query {
  colunas = "";
  ordem = "";
  filtros: Array<[string, unknown]> = [];
  incluidos: Array<[string, unknown[]]> = [];
  faixa: [number, number] = [0, 999];
  constructor(readonly tabela: string) {}
  select(columns: string) { this.colunas = columns; return this; }
  eq(field: string, value: unknown) { this.filtros.push([field, value]); return this; }
  in(field: string, values: unknown[]) { this.incluidos.push([field, values]); return this; }
  order(field: string) { this.ordem = field; return this; }
  limit(total: number) { this.faixa = [0, total - 1]; return this; }
  range(start: number, end: number) { this.faixa = [start, end]; return this; }
  or() { return this; }
  async maybeSingle() { const r = await this.executar(); return { ...r, data: r.data?.[0] ?? null }; }
  then(resolve: (r: unknown) => unknown, reject?: (e: unknown) => unknown) { return this.executar().then(resolve, reject); }
  async executar() {
    readings.push({ tabela: this.tabela, colunas: this.colunas, ordem: this.ordem, faixa: this.faixa, filtros: this.filtros, incluidos: this.incluidos });
    if (failuresByTable[this.tabela]) return { data: null, error: failuresByTable[this.tabela] };
    if (this.tabela === TABLE && failure) return { data: null, error: failure };
    const data = (rows[this.tabela] ?? [])
      .filter((r) => this.filtros.every(([field, value]) => r[field] === value))
      .filter((r) => this.incluidos.every(([field, values]) => values.includes(r[field])))
      .sort((a, b) => String(a[this.ordem]).localeCompare(String(b[this.ordem])))
      .slice(this.faixa[0], this.faixa[1] + 1)
      .map((r) => Object.fromEntries(this.colunas.split(",").map((c) => c.trim()).map((c) => [c, r[c]])));
    return { data: data, error: null };
  }
}

function click(id: string, organization_id = ORG, contact_id = CONTACT): Row {
  return {
    id, organization_id, contact_id, ctwa_clid: `clique-${id}`,
    captured_at: "2026-10-26T12:00:00Z", status: "sent", attempted_at: "2026-10-26T12:00:01Z", created_at: "2026-10-26T12:00:00Z",
    first_message_id: "mensagem-interna", event_id: "evento-interno", activation_at_capture: "configuracao-interna",
    claim_token: "PRIVADO-TOKEN", claimed_until: "PRIVADO-LEASE", reason: "PRIVADO-MOTIVO", detail: "PRIVADO-DETALHE",
  };
}

beforeEach(() => {
  failure = null; failuresByTable = {}; readings.length = 0;
  rows = {
    organizations: [{ id: ORG, legal_name: "Empresa sintética", display_name: "Sintética", country: "BR", settings: {} }],
    contacts: [{ id: CONTACT, organization_id: ORG, name: "Pessoa sintética", phone_number: null, wa_lid: null, tags: [], custom_fields: {} }],
  };
  mock.admin.mockReturnValue({ from: (table: string) => new Query(table) });
});

describe("CTWA collection with optional fees", () => {
  const LEAD = "lead-do-titular";
  const CONTRACT = "contrato-do-titular";
  const message = "Could not find the table 'public.honorarios_contratos' in the schema cache";

  beforeEach(() => {
    rows.crm_leads = [
      { id: LEAD, organization_id: ORG, contact_id: CONTACT },
      { id: "lead-de-outro-contato", organization_id: ORG, contact_id: "contato-b" },
      { id: "lead-de-outro-tenant", organization_id: "org-b", contact_id: CONTACT },
    ];
    rows[TABLE] = [click("proprio")];
  });

  it.each(["42P01", "PGRST205"])("omits only the missing module (%s) and keeps the CTWA section", async (code) => {
    failuresByTable.honorarios_contratos = { code, message: message };
    const payload = await collectExportData(order);
    expect(payload.honorarios_contratos).toEqual([]);
    expect(payload.honorarios_parcelas).toEqual([]);
    expect(payload.meta_ctwa_click_dispatches?.[0]?.ctwa_clid).toBe("clique-proprio");
    expect(readings.some((l) => l.tabela === "honorarios_parcelas")).toBe(false);
  });

  it.each(["42501", "PGRST204", "57014", "XX000"])("does not hide %s even with missing table message", async (code) => {
    failuresByTable.honorarios_contratos = { code, message: message };
    await expect(collectExportData(order)).rejects.toThrow("honorarios_contratos_load_failed");
  });

  it("PGRST205 in mandatory table continues to prevent export", async () => {
    failuresByTable[TABLE] = { code: "PGRST205", message: message };
    await expect(collectExportData(order)).rejects.toEqual(failuresByTable[TABLE]);
  });

  it.each(["42P01", "PGRST205"])("does not deliver partially installed module if missing installments (%s)", async (code) => {
    rows.honorarios_contratos = [{ id: CONTRACT, organization_id: ORG, lead_id: LEAD }];
    failuresByTable.honorarios_parcelas = { code, message: message };
    await expect(collectExportData(order)).rejects.toThrow("honorarios_parcelas_load_failed");
  });

  it("present module keeps contract/installments only for the organization and the holder's leads", async () => {
    rows.honorarios_contratos = [
      { id: CONTRACT, organization_id: ORG, lead_id: LEAD, modelo: "fixo" },
      { id: "contrato-outro-contato", organization_id: ORG, lead_id: "lead-de-outro-contato" },
      { id: "contrato-outro-tenant", organization_id: "org-b", lead_id: LEAD },
    ];
    rows.honorarios_parcelas = [
      { id: "parcela-propria", organization_id: ORG, contrato_id: CONTRACT, numero: 1 },
      { id: "parcela-outro-contato", organization_id: ORG, contrato_id: "contrato-outro-contato", numero: 1 },
      { id: "parcela-outro-tenant", organization_id: "org-b", contrato_id: CONTRACT, numero: 1 },
    ];
    const payload = await collectExportData(order);
    expect(payload.honorarios_contratos.map((c) => c.id)).toEqual([CONTRACT]);
    expect(payload.honorarios_parcelas.map((p) => p.id)).toEqual(["parcela-propria"]);
    expect(readings.find((l) => l.tabela === "honorarios_contratos")).toMatchObject({ filtros: [["organization_id", ORG]], incluidos: [["lead_id", [LEAD]]] });
    expect(readings.find((l) => l.tabela === "honorarios_parcelas")).toMatchObject({ filtros: [["organization_id", ORG]], incluidos: [["contrato_id", [CONTRACT]]] });
  });
});

describe("LGPD access to CTWA clicks", () => {
  it("delivers only owner clicks and does not take tokens or internal details in the copy", async () => {
    rows[TABLE] = [click("proprio"), click("outro-contato", ORG, "contato-b"), click("outro-tenant", "org-b", CONTACT)];
    const payload = await collectExportData(order);
    const expected = [{ ctwa_clid: "clique-proprio", captured_at: "2026-10-26T12:00:00Z", status: "sent", attempted_at: "2026-10-26T12:00:01Z", created_at: "2026-10-26T12:00:00Z" }];
    expect(payload.meta_ctwa_click_dispatches).toEqual(expected);
    expect(dataSubjectCopy(payload, "BR").meta_ctwa_click_dispatches).toEqual(expected);
    expect(JSON.stringify(payload.meta_ctwa_click_dispatches)).not.toMatch(/PRIVADO|outro-|claim|event_id|first_message_id|activation_at_capture/);
    expect(readings.filter((l) => l.tabela === TABLE)[0]?.colunas).toBe("ctwa_clid, captured_at, status, attempted_at, created_at");
  });

  it("page beyond 500 per unique key even with tied dates", async () => {
    rows[TABLE] = Array.from({ length: 501 }, (_, i) => click(String(i).padStart(4, "0"))).reverse();
    const payload = await collectExportData(order);
    expect(payload.meta_ctwa_click_dispatches).toHaveLength(501);
    expect(payload.meta_ctwa_click_dispatches?.at(-1)?.ctwa_clid).toBe("clique-0500");
    expect(readings.filter((l) => l.tabela === TABLE).map((l) => [l.ordem, l.faixa])).toEqual([["id", [0, 499]], ["id", [500, 999]]]);
  });

  it("fails high instead of delivering empty if click query fails", async () => {
    failure = { message: "consulta_sintetica_recusada" };
    await expect(collectExportData(order)).rejects.toEqual(failure);
  });

  it("preserves the previous empty format and does not query clicks without an identifier", async () => {
    expect(await collectExportData(order)).not.toHaveProperty(TABLE);
    readings.length = 0;
    expect(await collectExportData({ ...order, contactId: null })).not.toHaveProperty(TABLE);
    expect(readings.map((l) => l.tabela)).toEqual(["organizations"]);
  });
});
