import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-de-cron-do-teste-1765";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: SECRET,
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));


let responsesRpc: Array<{ vencidas?: number; orfas?: number; expurgadas?: number }> = [];
let callsRpc = 0;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => {
      const r = responsesRpc[Math.min(callsRpc, responsesRpc.length - 1)] ?? {};
      callsRpc += 1;
      return { data: r, error: null };
    },
  }),
}));

function requestAuthorized(): Parameters<
  typeof import("@/app/api/v1/cron/media-retention/route").GET
>[0] {


  return { headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never;
}

async function callRoute() {
  const { GET } = await import("@/app/api/v1/cron/media-retention/route");
  const answer = await GET(requestAuthorized());
  return answer.json() as Promise<{ data: Record<string, number> }>;
}


function rowOfTrail(): Record<string, number> | undefined {
  const call = auditou.mock.calls.at(-1)?.[0] as
    | { action?: string; metadata?: Record<string, number> }
    | undefined;
  if (call?.action !== "retention.sweep_run") return undefined;
  return call.metadata;
}

beforeEach(() => {
  auditou.mockClear();
  callsRpc = 0;
  responsesRpc = [{ vencidas: 0, orfas: 0, expurgadas: 0 }];
});

describe("media-retention — purge count reaches track (0435)", () => {
  it("the round that ONLY purged AUDITA and says how many lines left the queue", () => {
    responsesRpc = [{ vencidas: 0, orfas: 0, expurgadas: 2 }];

    return callRoute().then((body) => {
      expect(auditou).toHaveBeenCalledTimes(1);
      expect(body.data).toMatchObject({ vencidas: 0, orfas: 0, expurgadas: 2 });

      expect(rowOfTrail()).toMatchObject({ origem: "media-retention", expurgadas: 2 });
    });
  });

  it("round with nothing to do remains silent (the direction that cannot be lost)", () => {


    responsesRpc = [{ vencidas: 0, orfas: 0, expurgadas: 0 }];

    return callRoute().then((body) => {
      expect(auditou).not.toHaveBeenCalled();
      expect(body.data).toMatchObject({ vencidas: 0, orfas: 0, expurgadas: 0 });
    });
  });

  it("the round that queues continues auditing, and now it also says what it purged", () => {
    responsesRpc = [{ vencidas: 3, orfas: 1, expurgadas: 5 }];

    return callRoute().then((body) => {
      expect(auditou).toHaveBeenCalledTimes(1);
      expect(body.data).toMatchObject({ vencidas: 3, orfas: 1, expurgadas: 5 });
      expect(rowOfTrail()).toMatchObject({ vencidas: 3, orfas: 1, expurgadas: 5 });
    });
  });

  it("the count is ADDED between the tandas, and the last tanda that lined up decides the round", () => {
    responsesRpc = [
      { vencidas: 500, orfas: 0, expurgadas: 0 },
      { vencidas: 500, orfas: 0, expurgadas: 3 },
      { vencidas: 4, orfas: 0, expurgadas: 7 },
    ];

    return callRoute().then((body) => {
      expect(body.data).toMatchObject({ vencidas: 1004, orfas: 0, expurgadas: 10, tandas: 3 });
      expect(rowOfTrail()).toMatchObject({ vencidas: 1004, expurgadas: 10, tandas: 3 });
    });
  });

  it("the purge does NOT interrupt the loop: the tanda that queues continues to queue", () => {
    responsesRpc = [
      { vencidas: 500, orfas: 0, expurgadas: 4 },
      { vencidas: 12, orfas: 0, expurgadas: 0 },
    ];

    return callRoute().then((body) => {
      expect(callsRpc).toBe(2);
      expect(body.data).toMatchObject({ vencidas: 512, expurgadas: 4, tandas: 2 });
    });
  });

  it("an old function (without the `expurgadas` key) does not break the round", () => {
    responsesRpc = [{ vencidas: 1, orfas: 0 }];

    return callRoute().then((body) => {
      expect(body.data).toMatchObject({ vencidas: 1, orfas: 0, expurgadas: 0 });
      expect(auditou).toHaveBeenCalledTimes(1);
    });
  });
});
