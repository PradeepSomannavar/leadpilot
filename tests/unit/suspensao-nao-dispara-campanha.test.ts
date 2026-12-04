import { describe, expect, it, vi } from "vitest";

const notices = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);
vi.mock("@/lib/logger", () => ({
  logger: {
    info: () => undefined,
    error: () => undefined,
    warn: (msg: string, meta: Record<string, unknown>) => notices.push([msg, meta]),
  },
}));

import { registrarExcecaoDoEnvio, rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

type Row = Record<string, unknown>;

interface Call {
  tabela: string;
  operacao: "select" | "update";
  /** Did the query embed `organizations…!inner(status)` (which makes `organizations.status` cut)? */
  embuteOrgInner: boolean;
  /** Did the query filter `organizations.status`? */
  filtraStatusDaOrg: boolean;

  notIn: boolean;
}

function fakeAdmin(opts: { campanhas: Row[]; erroNaBusca?: string }) {
  const calls: Call[] = [];
  const tables: Record<string, Row[]> = { campaigns: opts.campanhas };
  const builder = (table: string) => {
    const c: Call = { tabela: table, operacao: "select", embuteOrgInner: false, filtraStatusDaOrg: false, notIn: false };
    const filters: Array<(l: Row) => boolean> = [];
    let limit = Infinity;
    let patch: Row | null = null;
    const resolveLocal = () => {
      calls.push(c);
      if (opts.erroNaBusca && table === "campaigns" && c.operacao === "select") {
        return { data: null, error: { message: opts.erroNaBusca } };
      }
      const rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l))).slice(0, limit);
      if (patch) for (const l of rows) Object.assign(l, patch);
      return { data: rows, error: null };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(target, metodo) {
          switch (metodo) {
            case "then":
              return (ok: (v: unknown) => unknown) => Promise.resolve(resolveLocal()).then(ok);
            case "maybeSingle":
            case "single":
              return async () => ({ data: resolveLocal().data?.[0] ?? null, error: null });
            case "select":
              return (cols?: unknown) => {
                if (typeof cols === "string" && /organizations[^,(]*!inner\(/.test(cols)) c.embuteOrgInner = true;
                return b;
              };
            case "update":
              return (p: Row) => {
                c.operacao = "update";
                patch = p;
                return b;
              };
            case "eq":
              return (column: string, value: unknown) => {
                if (column === "organizations.status") {
                  c.filtraStatusDaOrg = true;
                  if (c.embuteOrgInner) filters.push((l) => (l.organizations as { status?: string } | null)?.status === value);
                } else {
                  filters.push((l) => !(column in l) || l[column] === value);
                }
                return b;
              };
            case "in":
              return (column: string, values: unknown[]) => {
                filters.push((l) => !(column in l) || values.includes(l[column]));
                return b;
              };
            case "lte":
              return (column: string, value: string) => {
                filters.push((l) => !(column in l) || String(l[column]) <= value);
                return b;
              };
            case "limit":
              return (n: number) => {
                limit = n;
                return b;
              };
            case "not":
              return (column: string, op: string) => {
                if (column === "organization_id" && op === "in") c.notIn = true;
                return b;
              };
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  return { admin: { from: (t: string) => builder(t) }, chamadas: calls };
}

const ORG_STOPPED = "11111111-1111-4111-8111-111111111111";
const ORG_ACTIVE = "22222222-2222-4222-8222-222222222222";
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString();

function campaign(id: string, org: string, status: "running" | "scheduled", orgStatus: string, channel = `canal-${id}`): Row {
  return {
    id,
    organization_id: org,
    channel_session_id: channel,
    status,
    scheduled_at: YESTERDAY,
    started_at: status === "running" ? YESTERDAY : null,
    organizations: { status: orgStatus },
  };
}

describe("suspension × campaign", () => {
  it("the round does not read the list of stopped orgs — the cut is embedded in the query", async () => {
    const { admin, chamadas: calls } = fakeAdmin({ campanhas: [] });
    await rodarUmaRodadaDeCampanha(admin as never);
    expect(calls.some((c) => c.tabela === "organizations")).toBe(false);
    const choice = calls.find((c) => c.tabela === "campaigns" && c.operacao === "select");
    expect(choice).toMatchObject({ embuteOrgInner: true, filtraStatusDaOrg: true, notIn: false });
    for (const c of calls) expect(c.notIn, JSON.stringify(c)).toBe(false);
  });

  it("⭐ 30 stopped org campaigns ahead do not take away the operating org's turn (the cutoff is BEFORE the limit)", async () => {
    const stops = Array.from({ length: 30 }, (_, i) => campaign(`parada${String(i).padStart(2, "0")}`, ORG_STOPPED, "running", "suspended"));
    const { admin } = fakeAdmin({ campanhas: [...stops, campaign("ativa-01", ORG_ACTIVE, "running", "active")] });
    const r = await rodarUmaRodadaDeCampanha(admin as never);
    expect(r.detalhe).toContain("ativa-01:");
    expect(r.detalhe).not.toContain("parada");
  });

  it("⭐ the PROMOTION of scheduled ones does not promote that of the org at a standstill and does not leave the operator without a turn", async () => {
    const stops = Array.from({ length: 150 }, (_, i) => campaign(`agendada-parada-${i}`, ORG_STOPPED, "scheduled", "suspended"));
    const active = campaign("agendada-ativa", ORG_ACTIVE, "scheduled", "active");
    const { admin, chamadas: calls } = fakeAdmin({ campanhas: [...stops, active] });
    const r = await rodarUmaRodadaDeCampanha(admin as never);

    expect(active.status).not.toBe("scheduled");
    expect(stops.filter((c) => c.status !== "scheduled")).toHaveLength(0);
    expect(r.promovidas).toBe(1);

    const promotion = calls.find((c) => c.tabela === "campaigns" && c.operacao === "update");
    expect(promotion?.filtraStatusDaOrg).toBe(false);
  });
});

describe("search for ongoing campaigns failed", () => {
  it("⭐ logs the error and does not respond 'nothing to do' — the failure is not disguised as an empty round", async () => {
    notices.length = 0;
    const { admin } = fakeAdmin({ campanhas: [], erroNaBusca: "timeout do PostgREST" });
    const r = await rodarUmaRodadaDeCampanha(admin as never);

    expect(r.detalhe).toBe("busca_falhou");
    expect(r.enviadas).toBe(0);
    expect(notices).toContainEqual(["[campanha] busca das campanhas em andamento falhou", { motivo: "timeout do PostgREST" }]);
  });
});

describe("shipping exception × organization stopped", () => {

  function adminThatWrites() {
    const recorded: Array<Record<string, unknown>> = [];
    const b: Record<string, unknown> = {
      update: (payload: Record<string, unknown>) => {
        recorded.push(payload);
        return b;
      },
      eq: () => b,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return { admin: { from: () => b } as never, gravados: recorded };
  }

  it("org stopped in the middle of sending returns the recipient to the queue, without send_exception", async () => {
    const { admin, gravados: recorded } = adminThatWrites();
    await expect(registrarExcecaoDoEnvio(admin, "dest-1", new OrgNaoOperanteError("org"))).resolves.toBe("org_nao_operante");
    expect(recorded).toEqual([{ status: "pending", sending_at: null }]);
  });

  it("control: another error continues marking failed/send_exception with the reason", async () => {
    const { admin, gravados: recorded } = adminThatWrites();
    await expect(registrarExcecaoDoEnvio(admin, "dest-1", new Error("rede"))).resolves.toBe("falhou");
    expect(recorded).toEqual([{ status: "failed", last_error_code: "send_exception", last_error_detail: "rede" }]);
  });
});

vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: async () => ({ rows: [] }) }),
}));
