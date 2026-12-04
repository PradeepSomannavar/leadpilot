import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadMock = vi.fn();
const updateEqMock = vi.fn();


const messageRow = {
  id: "msg1",
  organization_id: "org1",
  type: "audio" as string,
  media_mime: "audio/ogg",
  media_storage_path: "org1/conv1/msg1.ogg" as string | null,
  media_derived_status: null as string | null,

  body: null as string | null,
};

let bindingOfView: { provider: string; model_id: string; credential_id: string | null } | null = null;
let agentWithVideo: Record<string, unknown> | null = { id: "v1" };

let redacted: boolean;


let filtersUpdate: [string, string, string][];


let recordingsEfetivas: Record<string, unknown>[];


const BODY_ANONYMIZED = "[mensagem anonimizada]";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row =
        table === "ai_purpose_bindings"
          ? bindingOfView
          : table === "ai_agent_versions"
            ? agentWithVideo
            : messageRow;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: row, error: null }),
        single: async () => ({ data: row, error: null }),
        update: (patch: Record<string, unknown>) => {
          updateEqMock(patch);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = new Proxy(
            {
              eq: (c: string, v: string) => {
                filtersUpdate.push(["eq", c, v]);
                return chain;
              },
              neq: (c: string, v: string) => {
                filtersUpdate.push(["neq", c, v]);
                return chain;
              },
              filter: (c: string, op: string, v: string) => {
                filtersUpdate.push([op, c, v]);
                return chain;
              },
              select: () => {
                filtersUpdate.push(["select", "*", ""]);
                return chain;
              },
              then: (onFulfilled: (v: unknown) => void, onRejected?: (e: unknown) => void) => {


                const now: Record<string, unknown> = {
                  ...messageRow,
                  body: redacted ? BODY_ANONYMIZED : messageRow.body,
                };
                const home = filtersUpdate.every(([op, c, v]) => {
                  const current = now[c];
                  if (op === "eq") return current !== null && current === v;
                  if (op === "neq") return current !== null && current !== v;
                  if (op === "isdistinct") return current !== v;
                  return true;
                });
                if (home) recordingsEfetivas.push(patch);
                const p = Promise.resolve({ data: home ? [messageRow] : [], error: null });
                return p.then(onFulfilled, onRejected);
              },
            },
            { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain) },
          );
          return chain;
        },
      };


      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
      });
      return chain;
    },
    storage: { from: () => ({ download: downloadMock }) },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(),
}));

vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openai",
    apiKey: "sk-test",
    origemDaChave: "credencial_da_organizacao",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off" as const, tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
    baseUrl: null,
  })),
}));

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { deriveMediaText } from "@/lib/messaging/media/derive";

function eventRow(attempts = 0) {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts,
  };
}

function deriveWithBecomesRedacted() {
  vi.mocked(deriveMediaText).mockImplementation(async () => {
    redacted = true;
    return "transcrição do áudio real";
  });
}

describe("deriveMessageMedia — LGPD: does not record transcript in already written message (#1991)", () => {
  beforeEach(() => {
    redacted = false;
    filtersUpdate = [];
    recordingsEfetivas = [];
    downloadMock.mockReset().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
    updateEqMock.mockReset();
    messageRow.media_derived_status = null;
    messageRow.type = "audio";
    messageRow.media_storage_path = "org1/conv1/msg1.ogg";
    messageRow.media_mime = "audio/ogg";
    messageRow.body = null;
    bindingOfView = null;
    agentWithVideo = { id: "v1" };
    vi.mocked(deriveMediaText).mockReset().mockResolvedValue("transcrição do áudio real");
  });

  it("voice note without caption (body NULL) is transcribed — the guard cannot refuse it", async () => {
    messageRow.body = null;
    const r = await deriveMessageMedia(eventRow());
    expect(r.status, `detail=${r.detail}`).toBe("ok");
  });

  it("image with caption is transcribed", async () => {
    messageRow.type = "image";
    messageRow.media_mime = "image/jpeg";
    messageRow.body = "olha isso";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status, `detail=${r.detail}`).toBe("ok");
  });

  it("read → anonymize → write: transcript is NOT written (no effective UPDATE)", async () => {
    deriveWithBecomesRedacted();

    const r = await deriveMessageMedia(eventRow());


    expect(r.status).not.toBe("ok");
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("message_redacted");
  });

  it("reads → anonymizes → fails on last attempt: failed does NOT rewrite the metadata that the cascade zeroed", async () => {
    vi.mocked(deriveMediaText).mockImplementation(async () => {
      redacted = true;
      throw new Error("provedor fora do ar");
    });

    const r = await deriveMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(expect.objectContaining({ media_derived_status: "failed" }));
    expect(
      recordingsEfetivas.filter((g) => "metadata" in g),
      "o failed regravou metadata numa mensagem anonimizada",
    ).toEqual([]);
  });

  it("control: last attempt failed in live message writes failed with reason", async () => {
    vi.mocked(deriveMediaText).mockRejectedValue(new Error("provedor fora do ar"));

    const r = await deriveMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    expect(recordingsEfetivas).toContainEqual(
      expect.objectContaining({
        media_derived_status: "failed",
        metadata: expect.objectContaining({ media_derived_motivo: expect.stringMatching(/\S/) }),
      }),
    );
  });

  it("live message (unredacted) writes normal — happy path control", async () => {
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_text: "transcrição do áudio real", media_derived_status: "ready" }),
    );
  });
});