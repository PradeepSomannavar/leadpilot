import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { emitirMudancaVindaDoGoogle, transicaoVindaDoGoogle, type EstadoDoCompromisso } from "./mudanca-vinda-do-google";

const BEFORE: EstadoDoCompromisso = {
  id: "a1",
  contact_id: "c1",
  starts_at: "2026-10-23T13:00:00.000Z",
  ends_at: "2026-10-23T14:00:00.000Z",
  time_zone: "America/Sao_Paulo",
  status: "confirmed",
};

describe("transition from Google", () => {
  it("time changed → rescheduled", () => {
    expect(transicaoVindaDoGoogle(BEFORE, { ...BEFORE, starts_at: "2026-10-23T15:00:00.000Z", ends_at: "2026-10-23T16:00:00.000Z" })).toBe(
      "rescheduled",
    );
  });

  it("changing only the end is also rescheduling", () => {
    expect(transicaoVindaDoGoogle(BEFORE, { ...BEFORE, ends_at: "2026-10-23T14:30:00.000Z" })).toBe("rescheduled");
  });

  it("cancelled in Google → cancelled", () => {
    expect(transicaoVindaDoGoogle(BEFORE, { ...BEFORE, status: "cancelled" })).toBe("cancelled");
  });

  it("the same instant written differently is not a change", () => {
    expect(transicaoVindaDoGoogle(BEFORE, { ...BEFORE, starts_at: "2026-10-23T10:00:00-03:00" })).toBeNull();
  });

  it("an appointment that was no longer live produces no news", () => {
    expect(transicaoVindaDoGoogle({ ...BEFORE, status: "cancelled" }, { ...BEFORE, status: "cancelled" })).toBeNull();
  });
});

function fakeDb(rpcError: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: null, error: rpcError }));
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "eq"]) builder[m] = () => builder;
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
  return { db: { from: () => builder, rpc } as unknown as SupabaseClient, rpc };
}

describe("emit a change from Google", () => {
  it("emits appointment.rescheduled with google author for the correct organization", async () => {
    const { db, rpc } = fakeDb();
    await emitirMudancaVindaDoGoogle(db, "org-1", BEFORE, { ...BEFORE, starts_at: "2026-10-23T15:00:00.000Z" });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(name).toBe("emit_event");
    expect(args.p_organization_id).toBe("org-1");
    expect(args.p_event_type).toBe("appointment.rescheduled");
    expect((args.p_payload as Record<string, unknown>).autor).toBe("google");
  });

  it("without a change, emits nothing", async () => {
    const { db, rpc } = fakeDb();
    await emitirMudancaVindaDoGoogle(db, "org-1", BEFORE, { ...BEFORE });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an emission failure does not throw — synchronization already stored the change", async () => {
    const { db } = fakeDb({ message: "boom" });
    await expect(
      emitirMudancaVindaDoGoogle(db, "org-1", BEFORE, { ...BEFORE, status: "cancelled" }),
    ).resolves.toBeUndefined();
  });
});
