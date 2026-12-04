import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionSignupIntent } from "./intencao-assinada";
import { bancoFalso, filtros } from "@/tests/helpers/banco-falso-da-cobranca";
import { readSubscriptionSignupIntent, firstPaymentPending, INTENT_VALIDITY_MS } from "./contratacao";

const USER = "11111111-1111-4111-8111-111111111111";
let ORG: string;
const PLAN = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-10-27T12:00:00Z");
let org: Record<string, unknown>;
let subscription: Record<string, unknown>;
let audit: Record<string, unknown> | null;
let moreNew: Array<Record<string, unknown>>;
let errorLocal = false;
function database() {
  return bancoFalso((c) => ({
    data: c.tabela === "organizations" ? org : c.tabela === "cobranca_assinaturas" ? subscription : audit ? [...moreNew, audit] : null,
    error: errorLocal ? { message: "unavailable" } : null,
  }));
}
beforeEach(() => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-controlado-so-para-qa");
  org = { created_by: USER, created_at: new Date(NOW - 60_000).toISOString(), status: "suspended", suspended_kind: "cobranca" };
  subscription = { plano_id: PLAN, estado: "trial", pagamento_inicial_pendente: true, periodo_pago_desde: null };
  audit = { id: "44444444-4444-4444-8444-444444444444", created_at: new Date(NOW - 120_000).toISOString(), metadata: { contratacao: createSubscriptionSignupIntent(USER, PLAN, NOW - 120_000) } };
  ORG = (audit.metadata as { contratacao: { organization_id: string } }).contratacao.organization_id;
  moreNew = [];
  errorLocal = false;
});
describe("Audited intent to continue registration", () => {
  it("Preserves plan, person and company without writes or RPC", async () => {
    const db = database();
    expect(await readSubscriptionSignupIntent(db.cliente as unknown as SupabaseClient, USER, ORG, NOW)).toMatchObject({ planoId: PLAN });
    expect(filtros(db.cadeias[0]!)).toContainEqual(["eq", "id", ORG]);
    expect(filtros(db.cadeias[1]!)).toContainEqual(["eq", "organization_id", ORG]);
    const proof = filtros(db.cadeias[2]!);
    expect(proof).toContainEqual(["eq", "actor_user_id", USER]);
    expect(proof).toContainEqual(["eq", "action", "auth.signup_requested"]);
    expect(proof).toContainEqual(["eq", "metadata->contratacao->>plano_id", PLAN]);
    expect(db.cadeias.every((c) => c.passos.every((p) => !["insert", "update", "delete"].includes(p.metodo)))).toBe(true);
    expect(db.rpcs).toEqual([]);
  });
  it.each([
    ["outro criador", { created_by: ORG }],
    ["administrative suspension", { suspended_kind: "administrativa" }],
    ["empresa operante", { status: "active" }],
    ["empresa anterior ao pedido", { created_at: new Date(NOW - 3_600_000).toISOString() }],
  ])("%s does not turn login into billing", async (_name, delta) => {
    Object.assign(org, delta);
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it("Another company of the same person and plan does not inherit original consent", async () => {
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, "55555555-5555-4555-8555-555555555555", NOW)).toBeNull();
  });
  it.each([
    ["paga", { estado: "ativa" }],
    ["período já pago", { periodo_pago_desde: "2026-10-01" }],
    ["sem flag inicial", { pagamento_inicial_pendente: false }],
  ])("%s is not an initial payment", async (_nameLocal, delta) => {
    Object.assign(subscription, delta);
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it("Cancellation preserves initial contracting UI but removes automatic continuation", async () => {
    subscription.estado = "cancelada";
    expect(firstPaymentPending(subscription as { pagamento_inicial_pendente: boolean; periodo_pago_desde: null; estado: string })).toBe(true);
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it("Editable metadata without an audited receipt does not count as intent", async () => {
    audit = null;
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it.each([
    ["plano diferente", { contratacao: { versao: 1, plano_id: ORG } }],
    ["versão desconhecida", { contratacao: { versao: 2, plano_id: PLAN } }],
    ["no intent", {}],
  ])("Receipt %s does not create checkout", async (_nameLocal2, metadata) => {
    audit!.metadata = metadata;
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it.each([NOW + 1, NOW - INTENT_VALIDITY_MS - 1])("Receipt outside the window (%s) does not create checkout", async (data) => {
    audit!.metadata = { contratacao: createSubscriptionSignupIntent(USER, PLAN, data) };
    expect(await readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).toBeNull();
  });
  it("Intent is the newest VALID one: a newer invalid row does not mask a valid row", async () => {
    const valid = (audit!.metadata as { contratacao: Record<string, unknown> }).contratacao;
    const other = createSubscriptionSignupIntent(USER, PLAN, NOW - 60_000)!;
    moreNew = [{ id: "55555555-5555-4555-8555-555555555555", created_at: new Date(NOW - 60_000).toISOString(),
      metadata: { contratacao: { ...other, assinatura: "0".repeat(64) } } }];
    const db = database();
    expect(await readSubscriptionSignupIntent(db.cliente as unknown as SupabaseClient, USER, ORG, NOW)).toEqual({ id: valid.nonce, planoId: PLAN });
    const proofLocal = db.cadeias[2]!;
    expect(proofLocal.passos).toContainEqual({ metodo: "lte", args: ["created_at", new Date(NOW).toISOString()] });
    expect(proofLocal.passos).toContainEqual({ metodo: "limit", args: [5] });
  });
  it("Read failure closes the path without inventing intent", async () => {
    errorLocal = true;
    await expect(readSubscriptionSignupIntent(database().cliente as unknown as SupabaseClient, USER, ORG, NOW)).rejects.toThrow("unavailable");
  });
  it("Absence of a subscription is not a pending initial payment", () => expect(firstPaymentPending(null)).toBe(false));
});
