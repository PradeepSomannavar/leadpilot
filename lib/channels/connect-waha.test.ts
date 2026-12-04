import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { connectWahaChannel, renomearSessaoParaOTeto } from "./connect-waha";
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const org = "20000000-0000-4000-8000-000000000001";
const key = "20000000-0000-4000-8000-000000000002";
const channel = { id: key, organization_id: org, waha_session_name: "owned", status: "STARTING", archived_at: null };
function fixture(rowLocal: Partial<typeof channel> & { phone_number?: string | null; metadata?: Record<string, unknown> } = {}) {
  const finishes: Record<string, unknown>[] = [];
  const inDatabase = { ...channel, phone_number: null as string | null, ...rowLocal };
  const reserved = { ...inDatabase, status: "STARTING" };
  const nameInitial = reserved.waha_session_name;
  const renames: string[] = [];
  const db = { rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "fn_reserve_channel_connection") return { data: { channel: reserved, receipt_id: key, lease_token: key, replay: false }, error: null };
    finishes.push(args);
    return { data: { ...inDatabase, waha_session_name: renames.at(-1) ?? nameInitial, status: args.p_status }, error: null };
  }),
    from: vi.fn(() => {
      let matches = true;
      let pending: Record<string, unknown> | null = null;
      const builder = {
        update(row: Record<string, unknown>) { pending = row; return builder; },
        eq(column: string, value: unknown) { matches &&= (inDatabase as Record<string, unknown>)[column] === value; return builder; },
        is(columnLocal: string, valueLocal: unknown) { matches &&= ((inDatabase as Record<string, unknown>)[columnLocal] ?? null) === valueLocal; return builder; },
        neq(columnLocal2: string, valueLocal2: unknown) { matches &&= (inDatabase as Record<string, unknown>)[columnLocal2] !== valueLocal2; return builder; },
        select() { return builder; },
        async maybeSingle() {
          if (matches && pending) renames.push(pending.waha_session_name as string);
          return { data: matches ? { id: inDatabase.id } : null, error: null };
        },
      };
      return builder;
    }),
  } as unknown as SupabaseClient;
  const transport = { getVerifiedSession: vi.fn(async () => null),
    createSession: vi.fn(async (nameLocal: string) => ({ created: true, session: { name: nameLocal, status: "STOPPED" } })),
    startExistingSession: vi.fn(async (nameLocal2: string) => ({ name: nameLocal2, status: "SCAN_QR_CODE" })),
    deleteSession: vi.fn(async () => {}), stopSession: vi.fn(async () => {}) };
  return { db, transport, finishes, renomeios: renames, input: { organizationId: org, idempotencyKey: key, userId: key, requestId: key } };
}
describe("Recoverable connection", () => {
  it("Publishes only status confirmed by transport and database", async () => {
    const f = fixture(); const result = await connectWahaChannel(f.db, f.db, f.transport, f.input);
    expect(result.channel.status).toBe("SCAN_QR_CODE");
    expect(f.finishes.map((c) => c.p_status)).toEqual(["remote_created", "SCAN_QR_CODE"]);
  });
  it("Creation timeout does not prove absence and preserves FAILED for repair", async () => {
    const f = fixture(); f.transport.createSession.mockRejectedValue(new Error("timeout"));
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toThrow("connection_repair_required");
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
    expect(f.finishes.at(-1)).toMatchObject({ p_status: "FAILED" });
  });
  it("Failure after own creation preserves the remote and marks FAILED", async () => {
    const f = fixture(); f.transport.startExistingSession.mockRejectedValue(new Error("bad_start"));
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toThrow("connection_repair_required");
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
    expect(f.finishes.at(-1)).toMatchObject({ p_status: "FAILED" });
  });
  it("Retry reuses the same identity after failure", async () => {
    const f = fixture(); f.transport.startExistingSession.mockRejectedValue(new Error("bad_start"));
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toThrow("connection_repair_required");
    f.transport.createSession.mockResolvedValue({ created: false, session: { name: "owned", status: "STOPPED" } });
    f.transport.startExistingSession.mockResolvedValue({ name: "owned", status: "SCAN_QR_CODE" });
    expect((await connectWahaChannel(f.db, f.db, f.transport, f.input)).channel.status).toBe("SCAN_QR_CODE");
    expect(f.transport.createSession).toHaveBeenNthCalledWith(2, "owned");
    expect(f.transport.startExistingSession).toHaveBeenNthCalledWith(2, "owned");
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
  });
  it("A preexisting session is not owned compensation of this call", async () => {
    const f = fixture(); f.transport.createSession.mockResolvedValue({ created: false, session: { name: "owned", status: "STOPPED" } });
    f.transport.startExistingSession.mockRejectedValue(new Error("bad_start"));
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toThrow("connection_repair_required");
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
  });
  it("A lost lease forbids destructive compensation", async () => {
    const f = fixture(); f.transport.startExistingSession.mockRejectedValue(new Error("bad_start"));
    vi.mocked(f.db.rpc).mockImplementation(((name: string) => Promise.resolve( name === "fn_reserve_channel_connection"
      ? { data: { channel, receipt_id: key, lease_token: key, replay: false }, error: null } as never
      : { data: null, error: { message: "connection_lease_lost", code: "55P03" } })) as unknown as typeof f.db.rpc);
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toThrow();
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
  });
  it("Confirmed replay does not touch transport", async () => {
    const f = fixture();
    vi.mocked(f.db.rpc).mockResolvedValue({ data: { channel: { ...channel, status: "SCAN_QR_CODE" }, receipt_id: key, replay: true }, error: null } as never);
    expect((await connectWahaChannel(f.db, f.db, f.transport, f.input)).replay).toBe(true);
    expect(f.transport.createSession).not.toHaveBeenCalled();expect(f.transport.deleteSession).not.toHaveBeenCalled();
  });
});

const NAME_LEGACY = `org_${org.replaceAll("-", "")}_${key.replaceAll("-", "")}`;

describe("Session name exceeding the WAHA limit", () => {
  it("The legacy name really has 69 characters", () => {
    expect(NAME_LEGACY).toHaveLength(69);
  });

  it("A never-paired channel is REPAIRED: transport receives a name within the limit", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: null });
    const resultLocal = await connectWahaChannel(f.db, f.db, f.transport, f.input);
    expect(f.renomeios).toHaveLength(1);
    const newLocal = f.renomeios[0]!;
    expect(newLocal.length).toBeLessThanOrEqual(54);
    expect(newLocal).toMatch(/^org_[0-9a-f]{8}_[0-9a-f]{32}$/);
    expect(f.transport.createSession).toHaveBeenCalledWith(newLocal);
    expect(f.transport.startExistingSession).toHaveBeenCalledWith(newLocal);
    expect(f.transport.createSession).not.toHaveBeenCalledWith(NAME_LEGACY);
    expect(resultLocal.channel.status).toBe("SCAN_QR_CODE");
  });

  it("A PAIRED stopped channel is NOT renamed: rejects with a reason without touching transport", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: "5511999990000", status: "STOPPED" });
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toMatchObject({
      code: "connection_session_name_too_long", status: 409,
      technical: { waha_session_name: NAME_LEGACY, comprimento: 69, teto: 54 },
    });
    expect(f.renomeios).toEqual([]);
    expect(f.transport.createSession).not.toHaveBeenCalled();
    expect(f.transport.startExistingSession).not.toHaveBeenCalled();
    expect(f.transport.stopSession).not.toHaveBeenCalled();
    expect(f.transport.deleteSession).not.toHaveBeenCalled();
    expect(f.finishes.at(-1)).toMatchObject({ p_status: "FAILED", p_reason: "session_name_too_long" });
  });

  it("A paired WORKING channel is not renamed either", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: "5511999990000", status: "WORKING" });
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toMatchObject({ code: "connection_session_name_too_long" });
    expect(f.renomeios).toEqual([]);
  });

  it("A name exactly at the 54-character limit follows the normal path without renaming", async () => {
    const nameLocal3 = "o".repeat(54);
    const f = fixture({ waha_session_name: nameLocal3 });
    expect((await connectWahaChannel(f.db, f.db, f.transport, f.input)).channel.status).toBe("SCAN_QR_CODE");
    expect(f.transport.createSession).toHaveBeenCalledWith(nameLocal3);
    expect(f.renomeios).toEqual([]);
  });

  it("A database-generated 45-character name since 0232 follows the normal path", async () => {
    const nameLocal4 = `org_${org.replaceAll("-", "").slice(0, 8)}_${key.replaceAll("-", "")}`;
    expect(nameLocal4).toHaveLength(45);
    const f = fixture({ waha_session_name: nameLocal4 });
    expect((await connectWahaChannel(f.db, f.db, f.transport, f.input)).channel.status).toBe("SCAN_QR_CODE");
    expect(f.transport.startExistingSession).toHaveBeenCalledWith(nameLocal4);
    expect(f.renomeios).toEqual([]);
  });
});

describe("renomearSessaoParaOTeto — the guard also lives in WHERE", () => {
  const target = { id: key, organization_id: org, waha_session_name: NAME_LEGACY };

  it("A PAIRED row does not match UPDATE: nobody is renamed and the function rejects", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: "5511999990000", status: "STOPPED" });
    await expect(renomearSessaoParaOTeto(f.db, target)).rejects.toMatchObject({
      code: "connection_session_name_too_long", status: 409,
      technical: { renomeio_recusado: true },
    });
    expect(f.renomeios).toEqual([]);
  });

  it("A WORKING row does not match UPDATE", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: null, status: "WORKING" });
    await expect(renomearSessaoParaOTeto(f.db, target)).rejects.toMatchObject({ code: "connection_session_name_too_long" });
    expect(f.renomeios).toEqual([]);
  });

  it("A never-paired row matches and receives the new name", async () => {
    const f = fixture({ waha_session_name: NAME_LEGACY, phone_number: null, status: "FAILED" });
    const newLocal2 = await renomearSessaoParaOTeto(f.db, target);
    expect(newLocal2).toMatch(/^org_[0-9a-f]{8}_[0-9a-f]{32}$/);
    expect(f.renomeios).toEqual([newLocal2]);
  });
});

describe("I1: connecting/reactivating resynchronizes the group filter", () => {
  it("A channel with ENABLED groups requests WhatsApp group reception after starting the session", async () => {
    const f = fixture();
    const fromOriginal = (f.db as unknown as { from: (t: string) => unknown }).from;
    const filters: Array<[string, unknown]> = [];
    (f.db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      if (t !== "channel_session_groups") return fromOriginal(t);
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => { filters.push([c, v]); return b; },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 1, error: null }).then(res),
      };
      return b;
    };
    const setReceiptOfGroups = vi.fn(async () => true);
    await connectWahaChannel(f.db, f.db, { ...f.transport, definirRecebimentoDeGrupos: setReceiptOfGroups }, f.input);
    expect(setReceiptOfGroups).toHaveBeenCalledWith("owned", true);
    expect(filters).toContainEqual(["organization_id", org]);
    expect(f.transport.startExistingSession.mock.invocationCallOrder[0])
      .toBeLessThan(setReceiptOfGroups.mock.invocationCallOrder[0]!);
  });
});

describe("Plan number limit", () => {
  it("⭐ Reservation PT402 propagates UNCHANGED — the route needs the message containing the limit", async () => {
    const f = fixture();
    const rejection = { code: "PT402", message: "limite_do_plano:canais:1" };
    vi.mocked(f.db.rpc).mockImplementationOnce((async () => ({ data: null, error: rejection })) as never);
    await expect(connectWahaChannel(f.db, f.db, f.transport, f.input)).rejects.toBe(rejection);
    expect(f.transport.createSession).not.toHaveBeenCalled();
  });
});

describe("Per-connection archive option (#999)", () => {
  it("Requests storage during creation ONLY when the channel option is enabled", async () => {
    const enabled = fixture({ metadata: { guardar_historico: true } });
    await connectWahaChannel(enabled.db, enabled.db, enabled.transport, enabled.input);
    expect(enabled.transport.createSession).toHaveBeenCalledWith("owned", { guardarHistorico: true });

    const disabled = fixture();
    await connectWahaChannel(disabled.db, disabled.db, disabled.transport, disabled.input);
    expect(disabled.transport.createSession).toHaveBeenCalledWith("owned");
  });
});
