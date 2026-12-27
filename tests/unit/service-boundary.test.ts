import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertCurrentServiceBoundary,
  type CurrentServiceBoundary,
} from "@/lib/customer-service/fronteira";
import { guardServiceTools, withServiceJob } from "@/lib/customer-service/fronteira-server";
import type { JobRow, Queryable } from "@/lib/agent-engine/queue/queue";

const boundary: CurrentServiceBoundary = {
  organization_id: "org",
  contact_id: "contact",
  conversation_id: "conversation",
  service_revision: 1,
  demanda_id: "demand",
  demanda_revision: 1,
  status: "open",
  demanda_fechada_em: null,
};
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});
describe("immutable frontier of service", () => {
  it("reopening does not resurrect job, demand closed and different tenant also vetoes", () => {
    expect(() => assertCurrentServiceBoundary(boundary, boundary)).not.toThrow();
    for (const changed of [
      { service_revision: 3 },
      { demanda_revision: 2 },
      { status: "closed" },
      { organization_id: "other" },
      { demanda_id: "new" },
      { demanda_fechada_em: "2026-01-01" },
    ]) {
      expect(() => assertCurrentServiceBoundary(boundary, { ...boundary, ...changed })).toThrow(
        "service_boundary_stale",
      );
    }
    expect(() => assertCurrentServiceBoundary(null, boundary)).toThrow("service_boundary_stale");
  });
  it("the lead's response opens the 1st demand and does NOT expire the follow-up; close, exchange or turn review expire", () => {
    const withoutRequest = { ...boundary, demanda_id: null, demanda_revision: null };
    expect(() => assertCurrentServiceBoundary(withoutRequest, boundary)).not.toThrow();


    for (const changed of [
      { demanda_fechada_em: "2026-01-01" },
      { service_revision: 2 },
      { status: "closed" },
    ]) {
      expect(() => assertCurrentServiceBoundary(withoutRequest, { ...boundary, ...changed })).toThrow(
        "service_boundary_stale",
      );
    }
  });
  it("closure between generation and tool prevents real HTTP transport; reopening too", async () => {
    let received = 0;
    const server = createServer((req, response) => {
      received++;
      response.writeHead(204).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("receiver");
    let current = { ...boundary };
    const db = {
      query: async (sql: string) => ({
        rows: [sql.includes("from job_queue") ? { current: true } : current],
      }),
    } as unknown as Queryable;
    const job = {
      id: "job",
      locked_by: "worker",
      claim_acquired_at: "2026-10-01T00:00:00Z",
      organization_id: "org",
      contact_id: "contact",
      kind: "inbound_turn",
      payload: { service_boundary: boundary },
    } as unknown as JobRow;
    await withServiceJob(db, job, async () => {
      const tools = guardServiceTools({
        send_message: {
          inputSchema: {} as never,
          execute: async () => {
            await fetch(`http://127.0.0.1:${address.port}`);
            return { ok: true };
          },
        },
      });
      const execute = tools?.send_message?.execute;
      if (!execute) throw new Error("missing execute");
      current = { ...current, status: "closed", service_revision: 2 };
      await expect(execute({}, {} as never)).rejects.toThrow("service_boundary_stale");
      current = { ...current, status: "open", service_revision: 3 };
      await expect(execute({}, {} as never)).rejects.toThrow("service_boundary_stale");
    });
    expect(received).toBe(0);
  });
  it("legacy work does not gain validity in the claim", async () => {
    const db = { query: async () => ({ rows: [boundary] }) } as unknown as Queryable;
    let operated = false;
    await expect(
      withServiceJob(db, { kind: "operator_turn", payload: {} } as JobRow, async () => {
        operated = true;
      }),
    ).rejects.toThrow("service_boundary_stale");
    expect(operated).toBe(false);
  });
});
