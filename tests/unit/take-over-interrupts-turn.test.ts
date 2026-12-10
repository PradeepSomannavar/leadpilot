import { describe, expect, it, vi } from "vitest";
import {
  guardServiceEffect,
  guardServiceTools,
  requireCurrentAutonomousTurn,
  withServiceJob,
} from "@/lib/customer-service/fronteira-server";
import type { JobRow, Queryable } from "@/lib/agent-engine/queue/queue";

const boundary = {
  organization_id: "org",
  contact_id: "contact",
  conversation_id: "conversation",
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
  status: "open",
  demanda_fechada_em: null,
};
const job = {
  id: "job",
  organization_id: "org",
  contact_id: "contact",
  kind: "inbound_turn",
  locked_by: "worker",
  claim_acquired_at: "2026-10-07T17:00:00.123456Z",
  payload: { service_boundary: boundary },
} as unknown as JobRow;
function world() {
  let current = true;
  const db = {
    query: vi.fn(async (sql: string) => ({
      rows: [sql.includes("from job_queue") ? { current: current } : boundary],
    })),
  } as unknown as Queryable;
  return {
    db,
    assumir: () => {
      current = false;
    },
    devolver: () => {

    },
  };
}
describe("shift loses command when human takes over", () => {
  it.each(["crm_book_appointment", "crm_update_lead", "send_message"])(
    "taking over before %s prevents the effect",
    async (name) => {
      const m = world();
      const effect = vi.fn(async () => ({ ok: true }));
      await withServiceJob(m.db, job, async () => {
        const tools = guardServiceTools({ [name]: { inputSchema: {} as never, execute: effect } });
        m.assumir();
        await expect(tools![name]!.execute!({}, {} as never)).rejects.toThrow(
          "service_boundary_stale",
        );
      });
      expect(effect).not.toHaveBeenCalled();
    },
  );
  it("assume and return does not resurrect the old shift or a retry", async () => {
    const m = world();
    await withServiceJob(m.db, job, async () => {
      m.assumir();
      m.devolver();
      await expect(guardServiceEffect()).rejects.toThrow("service_boundary_stale");
    });
    await expect(withServiceJob(m.db, job, async () => {})).rejects.toThrow(
      "service_boundary_stale",
    );
  });
  it("taken while waiting for the veto tool in the final guard, without undoing the previous", async () => {
    const m = world();
    let written = 0;
    await withServiceJob(m.db, job, async () => {
      const tools = guardServiceTools({
        reservar: {
          inputSchema: {} as never,
          execute: async () => {
            written++;
            await Promise.resolve().then(m.assumir);
            await guardServiceEffect();
            written++;
          },
        },
      });
      await expect(tools!.reservar!.execute!({}, {} as never)).rejects.toThrow(
        "service_boundary_stale",
      );
    });
    expect(written).toBe(1);
  });
  it("own turn's handoff maintains lease and its records can complete", async () => {
    const m = world();
    await withServiceJob(m.db, job, async () => {
      await guardServiceEffect();
      await guardServiceEffect();
    });
  });
  it.each(["transactional_delivery", "approved_reply", "operator_turn"] as const)(
    "does not win independent authority: %s",
    async (kind) => {
      const m = world();
      m.assumir();
      await expect(requireCurrentAutonomousTurn(m.db, { ...job, kind })).resolves.toBeUndefined();
      expect(m.db.query).not.toHaveBeenCalled();
    },
  );
  it("does not admit missing lease nor recompose acquisition with the current state", async () => {
    const m = world();
    await expect(
      requireCurrentAutonomousTurn(m.db, { ...job, claim_acquired_at: undefined }),
    ).rejects.toThrow("service_boundary_stale");
    await requireCurrentAutonomousTurn(m.db, job);
    expect(m.db.query).toHaveBeenLastCalledWith(expect.any(String), [
      "org",
      "job",
      "contact",
      "inbound_turn",
      "worker",
      "2026-10-07T17:00:00.123456Z",
    ]);
  });
});
