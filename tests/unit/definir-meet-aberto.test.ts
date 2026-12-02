import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

let role = "manager";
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
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, is_platform_admin: false, support: support })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Clínica", role: role })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: (nameLocal: string, args: Record<string, unknown>) => rpc(nameLocal, args) }),
}));

const { definirMeetAberto: setMeetOpen } = await import("@/app/actions/settings/definirMeetAberto");

const CALLED = { ligado: true, mudou: true };

beforeEach(() => {
  role = "manager";
  support = null;
  answerOfRpc = { data: CALLED, error: null };
  rpc.mockClear();
  revalidatePath.mockClear();
  auditadas.length = 0;
});

describe("definirMeetAberto", () => {
  it.each(["agent", "viewer"])("%s → without_permission, and RPC is NOT called", async (p) => {
    role = p;
    expect(await setMeetOpen(true)).toEqual({ ok: false, erro: "sem_permissao" });
    expect(rpc).not.toHaveBeenCalled();
    expect(auditadas).toEqual([]);
  });

  it("support read-only → read-only, and RPC is not called", async () => {
    support = {
      id: "s",
      organization_id: ORG,
      actor_user_id: USER,
      granted_user_id: USER,
      mode: "read_only",
      expires_at: null,
      ended_at: null,
    };
    expect(await setMeetOpen(true)).toEqual({ ok: false, erro: "somente_leitura" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("records by SESSION, with the organization resolved, and only audits what has changed", async () => {
    expect(await setMeetOpen(true)).toEqual({ ok: true, ligado: true, mudou: true });
    expect(rpc).toHaveBeenCalledWith("fn_definir_google_meet_acesso_aberto", {
      p_org: ORG,
      p_ligado: true,
    });
    expect(auditadas).toHaveLength(1);
    expect(auditadas[0]).toMatchObject({
      action: "agenda.meet_acesso_aberto_alterado",
      organizationId: ORG,
      resourceType: "organization",
      metadata: { ligado: true, mudou: true },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/app", "layout");
  });

  it("nothing changed → NO audit (the action registers changes, not button presses)", async () => {
    answerOfRpc = { data: { ligado: true, mudou: false }, error: null };
    expect(await setMeetOpen(true)).toEqual({ ok: true, ligado: true, mudou: false });
    expect(auditadas).toEqual([]);
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("Existing but unproven MFA → mfa, with its own phrase", async () => {
    answerOfRpc = { data: null, error: { code: "42501", message: "mfa_required" } };
    expect(await setMeetOpen(true)).toEqual({ ok: false, erro: "mfa" });
  });

  it("55P03 (paper deadline expired) → try_again: nothing was recorded", async () => {
    answerOfRpc = {
      data: null,
      error: { code: "55P03", message: "could not serialize access due to ..." },
    };
    expect(await setMeetOpen(true)).toEqual({ ok: false, erro: "tente_de_novo" });
  });

  it("the PRC returned an unexpected body → failure, never success", async () => {
    answerOfRpc = { data: { ligado: "sim" }, error: null };
    expect(await setMeetOpen(true)).toEqual({ ok: false, erro: "falha" });
    expect(auditadas).toEqual([]);
  });

  it("parameter that is not boolean and does not reach the RPC", async () => {
    expect(await setMeetOpen("sim" as never)).toEqual({ ok: false, erro: "falha" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
