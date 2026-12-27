import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ instalado: false, falha: false, lidas: [] as string[] }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://synthetic.test" } }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: (table: string) => {
    state.lidas.push(table);
    const object = table === "organizations" ? { legal_name: "Empresa Sintética", country: "BR", timezone: "America/Sao_Paulo" }
      : table === "contacts" ? { id: "contato-a", name: "Pessoa Sintética", custom_fields: {}, tags: [], source_metadata: {} }
      : table === "modulos_instalados" && state.instalado ? { modulo: "cadencias" } : null;
    const rows = table === "email_cadence_enrollments" ? [{ id: "inscricao-a", status: "parada", motivo_parada: "descadastro", rastreio_consentido: false }]
      : table === "email_cadence_events" ? [{ id: "evento-a", enrollment_id: "inscricao-a", tipo: "descadastrou" }] : [];
    const error = table === "email_cadence_enrollments" && state.falha ? { code: "42P01", message: "tabela faltou" } : null;
    const q: unknown = new Proxy({}, { get: (_, prop) => {
      if (prop === "then") return (ok: (v: unknown) => unknown, failure: (e: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error, count: 0 }).then(ok, failure);
      if (prop === "maybeSingle" || prop === "single") return async () => ({ data: object, error: null });
      return () => q;
    } });
    return q;
  }, rpc: async () => ({ data: null, error: null }),
}) }));
import { collectExportData } from "@/lib/lgpd/export-collector";
const args = { organizationId: "org-sintetica", requestId: "pedido-sintetico", contactId: "contato-a", externalCustomerId: null };
beforeEach(() => { state.instalado = false; state.falha = false; state.lidas = []; });
describe("cadence export preserves the contract for installations without the module", () => {
  it("absent module invents no keys and queries no module tables", async () => {
    const data = await collectExportData(args);
    expect(data).not.toHaveProperty("cadencias_inscricoes"); expect(data).not.toHaveProperty("cadencias_eventos");
    expect(state.lidas.some((t) => t.startsWith("email_cadence"))).toBe(false);
  });
  it("installed registry includes enrollments and transport-returned events", async () => {
    state.instalado = true;
    const data = await collectExportData(args);
    expect(data.cadencias_inscricoes).toEqual([expect.objectContaining({ id: "inscricao-a", motivo_parada: "descadastro" })]);
    expect(data.cadencias_eventos).toEqual([expect.objectContaining({ enrollment_id: "inscricao-a", tipo: "descadastrou" })]);
    expect(state.lidas).toContain("email_cadence_events");
  });
  it("installed module read failure aborts collection", async () => {
    state.instalado = true; state.falha = true;
    await expect(collectExportData(args)).rejects.toThrow("cadencias_export_load_failed");
  });
});
