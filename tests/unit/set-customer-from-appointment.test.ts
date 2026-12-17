import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

let role = "admin";
let support: Record<string, unknown> | null = null;
let answerOfRpc: { data: unknown; error: { code: string; message: string } | null } = {
  data: null,
  error: null,
};
const rpc = vi.fn(async (name: string, argsLocal: Record<string, unknown>) => answerOfRpc);
const auditadas: Array<Record<string, unknown>> = [];
const revalidatePath = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    auditadas.push(e);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, is_platform_admin: false, support: support })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Clínica", role: role })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: (nameLocal: string, args: Record<string, unknown>) => rpc(nameLocal, args) }),
}));

const { setCustomerFromAppointment: setCustomerByCalendar } = await import("@/app/actions/settings/setCustomerFromAppointment");

const CALLED = {
  ligado: true,
  mudou: true,
  ganharam_etiqueta: 3,
  perderam_etiqueta: 0,
  clientes: 3,
  com_agendamento_que_nao_conta: 0,
};

beforeEach(() => {
  role = "admin";
  support = null;
  answerOfRpc = { data: CALLED, error: null };
  rpc.mockClear();
  revalidatePath.mockClear();
  auditadas.length = 0;
});

describe("definirClientePelaAgenda", () => {
  it.each(["manager", "agent", "viewer"])("%s → without_permission, and RPC is NOT called", async (p) => {
    role = p;
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "sem_permissao" });
    expect(rpc).not.toHaveBeenCalled();
    expect(auditadas).toEqual([]);
  });

  it("support read-only → read-only, and RPC is not called", async () => {
    support = {
      id: "s",
      organization_id: ORG,
      actor_user_id: USER,
      auth_session_id: "a",
      previous_organization_id: null,
      expires_at: "2099-01-01",
      name: "Clínica",
      locale: null,
      access_mode: "support_readonly",
      status: "active",
    };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "somente_leitura" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("admin → RPC receives the organization of THE SESSION", async () => {
    await setCustomerByCalendar(true);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("fn_definir_cliente_pela_agenda", { p_org: ORG, p_ligado: true });
  });

  it("input that is not boolean (the action is a public endpoint) does not reach the RPC", async () => {
    const any: unknown = "true";
    expect(await setCustomerByCalendar(any as boolean)).toEqual({ ok: false, erro: "falha" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("42501 with mfa_required → mfa; 42501 without → without_permission; 55P03/40P01 → try_again", async () => {
    answerOfRpc = { data: null, error: { code: "42501", message: "cliente_pela_agenda_mfa_required" } };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "mfa" });
    answerOfRpc = { data: null, error: { code: "42501", message: "cliente_pela_agenda_forbidden" } };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "sem_permissao" });


    answerOfRpc = { data: null, error: { code: "55P03", message: "canceling statement due to lock timeout" } };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "tente_de_novo" });
    answerOfRpc = { data: null, error: { code: "40P01", message: "deadlock detected" } };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "tente_de_novo" });
    expect(auditadas).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("changed → audit with counts and layout invalidated; returns the body of the PRC", async () => {
    const r = await setCustomerByCalendar(true);
    expect(r).toEqual({ ok: true, ...CALLED });
    expect(auditadas).toEqual([
      expect.objectContaining({
        action: "crm.cliente_pela_agenda_alterado",
        actorUserId: USER,
        organizationId: ORG,
        resourceType: "organization",
        resourceId: ORG,
        metadata: CALLED,
      }),
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/app", "layout");
  });

  it("changed=false (was already on) → no audit", async () => {
    answerOfRpc = { data: { ...CALLED, mudou: false, ganharam_etiqueta: 0 }, error: null };
    const r = await setCustomerByCalendar(true);
    expect(r).toMatchObject({ ok: true, mudou: false });
    expect(auditadas).toEqual([]);
  });

  it("body WITHOUT the fourth number (bank that has not yet applied the appendix) → 0, and the action does not fail", async () => {
    const { com_agendamento_que_nao_conta: _, ...old } = CALLED;
    answerOfRpc = { data: old, error: null };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: true, ...CALLED });
  });

  it("unexpected PRC body → failure, no audit", async () => {
    answerOfRpc = { data: { ligado: "sim" }, error: null };
    expect(await setCustomerByCalendar(true)).toEqual({ ok: false, erro: "falha" });
    expect(auditadas).toEqual([]);
  });
});
