import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const auditSpy = vi.fn(async () => undefined);

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));



const order: string[] = [];
const revokeHitsSpy = vi.fn(async (dbLocal: unknown, orgLocal: string, contact: string) => {
  order.push("revogar_acessos_mcp");
  return 0;
});
vi.mock("@/lib/mcp/servidor-externo/do-agente/revogacao", () => ({
  revogarAcessosDoContato: (db: unknown, org: string, contactLocal: string) => revokeHitsSpy(db, org, contactLocal),
}));
const ADMIN = { cliente: "admin" };
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ADMIN }));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";
const USER = "c05e7a00-0000-4000-8000-0000000000a1";


const FUNCTION = "fn_apagar_contato_com_historico";

const calls: Array<{ tabela: string; op: string }> = [];
const counts: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
const rpcs: Array<{ nome: string; args: Record<string, unknown> | undefined }> = [];

interface ChainCount {
  eq: (column: string, value: unknown) => ChainCount;
  maybeSingle: () => Promise<{ data: null; error: null }>;
  then: (resolve: (value: unknown) => unknown) => unknown;
}

interface OptionsFake {
  missing?: boolean;

  vinculos?: number;

  erroContagem?: { message: string };

  rpcErro?: { code?: string; message: string };

  rpcFalse?: boolean;
}

function customerFalse(opts?: OptionsFake): unknown {
  return {
    from: (table: string) => {
      const ofThe = {
        eq: () => ofThe,
        select: () => ofThe,
        maybeSingle: async () => ({
          data: opts?.missing ? null : { id: CONTACT, organization_id: ORG },
          error: null,
        }),
        then: (r: (v: unknown) => unknown) => r({ error: null }),
      };
      return {

        select: (columns?: string, options?: { count?: string; head?: boolean }) => {
          if (options?.count) {
            const filters: Array<[string, unknown]> = [];
            const chain: ChainCount = {
              eq: (column, value) => {
                filters.push([column, value]);
                return chain;
              },
              maybeSingle: async () => ({ data: null, error: null }),
              then: (resolve) => {
                counts.push({ tabela: table, filtros: filters });
                return resolve(
                  opts?.erroContagem
                    ? { count: null, error: opts.erroContagem }
                    : { count: opts?.vinculos ?? 0, error: null },
                );
              },
            };
            return chain;
          }
          return {
            eq: () => ({
              eq: () => ({
                maybeSingle: async () =>
                  opts?.missing
                    ? { data: null, error: null }
                    : { data: { id: CONTACT, organization_id: ORG }, error: null },
              }),
            }),
          };
        },

        delete: () => {
          calls.push({ tabela: table, op: "delete" });
          return ofThe;
        },
      };
    },
    rpc: (name: string, args?: Record<string, unknown>) => {
      rpcs.push({ nome: name, args });
      order.push(name);
      if (name !== FUNCTION) return Promise.resolve({ data: null, error: null });
      if (opts?.rpcErro) return Promise.resolve({ data: null, error: opts.rpcErro });
      return Promise.resolve({ data: opts?.rpcFalse ? false : true, error: null });
    },
  };
}

function ctxFalse(): HandlerCtx {
  return { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" };
}

function lastAudit(): Record<string, unknown> | undefined {
  return (auditSpy.mock.calls.at(-1) as unknown as [Record<string, unknown>] | undefined)?.[0];
}

describe("deleteContactHandler", () => {
  beforeEach(() => {
    auditSpy.mockClear();
    calls.length = 0;
    counts.length = 0;
    rpcs.length = 0;
    order.length = 0;
    revokeHitsSpy.mockClear();
  });

  it("deletes entire record with ONE function call — no table deleted by route", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    const out = await deleteContactHandler(customerFalse() as never, ctxFalse(), CONTACT);
    expect(out).toEqual({ id: CONTACT });



    expect(calls).toEqual([]);
    expect(rpcs.filter((r) => r.nome === FUNCTION)).toEqual([
      { nome: FUNCTION, args: { p_contact_id: CONTACT, p_organization_id: ORG } },
    ]);



    expect(counts).toEqual([
      {
        tabela: "calendar_appointments",
        filtros: [
          ["contact_id", CONTACT],
          ["organization_id", ORG],
        ],
      },
    ]);
    expect(lastAudit()).toMatchObject({
      action: "contact.deleted",
      resourceId: CONTACT,
      organizationId: ORG,
    });

    expect(revokeHitsSpy).toHaveBeenCalledWith(ADMIN, ORG, CONTACT);
    expect(order.indexOf("revogar_acessos_mcp")).toBeLessThan(order.indexOf(FUNCTION));
  });

  it("failure to revoke MCP access on the third party does not stop the deletion", async () => {
    revokeHitsSpy.mockRejectedValueOnce(new Error("terceiro fora"));
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(deleteContactHandler(customerFalse() as never, ctxFalse(), CONTACT)).resolves.toEqual({ id: CONTACT });
  });

  it("contact with appointment in the calendar: 409 and the function is not even called (issue #752)", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(customerFalse({ vinculos: 1 }) as never, ctxFalse(), CONTACT),
    ).rejects.toMatchObject({
      status: 409,
      code: "state_conflict",


      details: {
      vinculos: ["1 appointment(s) on the calendar"],
        por_tabela: { calendar_appointments: 1 },
      },
    });

    expect(calls).toEqual([]);
    expect(rpcs.some((r) => r.nome === FUNCTION)).toBe(false);

    expect(revokeHitsSpy).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalledWith(expect.objectContaining({ action: "contact.deleted" }));
    expect(lastAudit()).toMatchObject({
      action: "contact.delete_blocked",
      resourceId: CONTACT,
      organizationId: ORG,
      metadata: { motivo: "vinculo_restrict", vinculos: ["1 appointment(s) on the calendar"], apagados: [] },
    });
  });

  it("the function fails: it audits EMPTY deletions and propagates the 409 (nothing was left in half)", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(
        customerFalse({ rpcErro: { code: "23503", message: "fk" } }) as never,
        ctxFalse(),
        CONTACT,
      ),
    ).rejects.toMatchObject({ status: 409, code: "state_conflict" });


    expect(calls).toEqual([]);
    expect(lastAudit()).toMatchObject({
      action: "contact.delete_blocked",
      resourceId: CONTACT,
      metadata: { motivo: "falha_ao_apagar", vinculos: [], apagados: [] },
    });
  });

  it("error that is not RESTRICT becomes 500, without even touching the table", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(
        customerFalse({ rpcErro: { code: "42501", message: "followup_job_internal" } }) as never,
        ctxFalse(),
        CONTACT,
      ),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
    expect(calls).toEqual([]);
  });

  it("failure to count the link does not continue to delete the history", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(
        customerFalse({ erroContagem: { message: "contagem fora do ar" } }) as never,
        ctxFalse(),
        CONTACT,
      ),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
    expect(calls).toEqual([]);
    expect(rpcs.some((r) => r.nome === FUNCTION)).toBe(false);
  });

  it("the function returns false (file inaccessible): 404 without auditing deletion", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(customerFalse({ rpcFalse: true }) as never, ctxFalse(), CONTACT),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(auditSpy).not.toHaveBeenCalledWith(expect.objectContaining({ action: "contact.deleted" }));
  });

  it("404 if the contact does not exist in the org", async () => {
    const { deleteContactHandler } = await import("@/app/api/v1/contacts/_handler");
    await expect(
      deleteContactHandler(customerFalse({ missing: true }) as never, ctxFalse(), CONTACT),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(auditSpy).not.toHaveBeenCalled();
    expect(rpcs.some((r) => r.nome === FUNCTION)).toBe(false);
  });
});
