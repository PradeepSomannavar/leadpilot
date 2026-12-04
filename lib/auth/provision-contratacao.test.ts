import { beforeEach, describe, expect, it, vi } from "vitest";
import { argumentos, bancoFalso, operacao, valorDoFiltro, type BancoFalso } from "@/tests/helpers/banco-falso-da-cobranca";
import { createSubscriptionSignupIntent } from "@/lib/cobranca/intencao-assinada";

const h = vi.hoisted(() => ({ banco: undefined as unknown as BancoFalso, audit: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
import { ensureTenantForUser } from "./provision";

const U = "11111111-1111-4111-8111-111111111111", P = "22222222-2222-4222-8222-222222222222";
const NATIVE = "33333333-3333-4333-8333-333333333333";
let receipt: ReturnType<typeof createSubscriptionSignupIntent>;
let membership: string | null;
let collision: boolean;

let reserved: { created_by: string } | null;
let reservedMemberships: Array<{ user_id: string; revoked_at: string | null }>;

let collisions: number;
let auditFailure: boolean;
const user = () => ({ id: U, email: "pessoa@example.test", user_metadata: { org_name: "Empresa fictícia", cobranca_plan_id: P, organization_id: "campo-editavel-ignorado" } });
const insertions = () => h.banco.cadeias.filter(c => c.tabela === "organizations" && operacao(c) === "insert")
  .map(c => argumentos(c, "insert")?.[0] as Record<string, unknown>);

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("INTERNAL_SECRET", "segredo-controlado-so-para-qa");
  receipt = createSubscriptionSignupIntent(U, P); membership = null; collision = false;
  reserved = null; reservedMemberships = []; collisions = Infinity; auditFailure = false;
  h.banco = bancoFalso(c => {
    if (c.tabela === "api_audit_log") {
      return auditFailure ? { data: null, error: { code: "57014", message: "timeout" } } : { data: [{ metadata: { contratacao: receipt } }] };
    }
    if (c.tabela === "user_organizations" && operacao(c) === "select") {
      if (valorDoFiltro(c, "eq", "organization_id")) return { data: reservedMemberships };
      return { data: membership ? { organization_id: membership } : null };
    }
    if (c.tabela === "organizations" && operacao(c) === "select") {
      return { data: reserved ? { id: valorDoFiltro(c, "eq", "id"), slug: "empresa-ficticia", ...reserved } : null };
    }
    if (c.tabela === "organizations" && operacao(c) === "insert") {
      const input = argumentos(c, "insert")?.[0] as Record<string, string>;
      if (collision && collisions-- > 0) return { data: null, error: { code: "23505", message: "colisao sintetica de QA" } };
      return { data: { id: input.id ?? NATIVE, slug: input.slug } };
    }
    return { data: null };
  });
});

describe("first company from the signed intent", () => {
  it("provisions only the server-reserved UUID, retaining native membership and audit", async () => {
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: true, organizationId: receipt!.organization_id });
    expect(insertions()).toEqual([expect.objectContaining({ id: receipt!.organization_id, created_by: U, status: "active" })]);
    const member = h.banco.cadeias.find(c => c.tabela === "user_organizations" && operacao(c) === "insert");
    expect(argumentos(member!, "insert")?.[0]).toMatchObject({ user_id: U, organization_id: receipt!.organization_id, role: "admin" });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "tenant.created_by_signup", organizationId: receipt!.organization_id }));
  });
  it("without a valid receipt, keeps native UUID generation without trusting metadata", async () => {
    receipt = null;
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: true, organizationId: NATIVE });
    expect(insertions()[0]).not.toHaveProperty("id");
  });
  it("a failed intent read does not crash signup: native company UUID with a log", async () => {
    auditFailure = true;
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: true, organizationId: NATIVE });
    expect(insertions()[0]).not.toHaveProperty("id");
    expect(h.warn).toHaveBeenCalledWith("signup_provisioning.intencao_indisponivel", expect.objectContaining({ userId: U }));
  });
  it("tampering with receipt UUID does not alter company UUID", async () => {
    receipt!.organization_id = NATIVE;
    await ensureTenantForUser(user());
    expect(insertions()[0]).not.toHaveProperty("id");
  });
  it("different users/plans cannot reuse the planned UUID", async () => {
    await ensureTenantForUser({ ...user(), id: NATIVE });
    expect(insertions()[0]).not.toHaveProperty("id");
  });
  it("existing active membership stays idempotent without reading intent or creating another company", async () => {
    membership = NATIVE;
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: false, organizationId: NATIVE });
    expect(insertions()).toEqual([]);
    expect(h.banco.cadeias.some(c => c.tabela === "api_audit_log")).toBe(false);
  });
  const members = () => h.banco.cadeias.filter(c => c.tabela === "user_organizations" && operacao(c) === "insert")
    .map(c => argumentos(c, "insert")?.[0] as Record<string, unknown>);

  it("⭐ intent company created earlier without membership (failed link): retry adopts it without a second company", async () => {
    collision = true; reserved = { created_by: U }; reservedMemberships = [];
    expect(await ensureTenantForUser(user(), { source: "recovery" })).toEqual({ provisioned: true, organizationId: receipt!.organization_id });
    expect(insertions()).toHaveLength(1);
    expect(members()).toEqual([expect.objectContaining({ user_id: U, organization_id: receipt!.organization_id, role: "admin" })]);
  });
  it("⭐ confirmation clicked twice: second call returns the same company without creating or relinking", async () => {
    collision = true; reserved = { created_by: U }; reservedMemberships = [{ user_id: U, revoked_at: null }];
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: false, organizationId: receipt!.organization_id });
    expect(insertions()).toHaveLength(1);
    expect(members()).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("reserved UUID occupied by another person company: retries without reserved id and leaves theirs untouched", async () => {
    collision = true; collisions = 1; reserved = { created_by: NATIVE };
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: true, organizationId: NATIVE });
    expect(insertions()[0]).toHaveProperty("id", receipt!.organization_id);
    expect(insertions()[1]).not.toHaveProperty("id");
    expect(members()).toEqual([expect.objectContaining({ organization_id: NATIVE })]);
  });
  it("slug-only collision (reserved UUID free): changes slug and retains reserved UUID", async () => {
    collision = true; collisions = 1; reserved = null;
    expect(await ensureTenantForUser(user())).toEqual({ provisioned: true, organizationId: receipt!.organization_id });
    expect(insertions().map(i => i.id)).toEqual([receipt!.organization_id, receipt!.organization_id]);
    expect(insertions()[1]!.slug).not.toBe(insertions()[0]!.slug);
  });
});
