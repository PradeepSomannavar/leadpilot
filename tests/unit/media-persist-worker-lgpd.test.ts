import { beforeEach, describe, expect, it, vi } from "vitest";

const BODY_ANONYMIZED = "[mensagem anonimizada]";

const read = {
  id: "msg1",
  organization_id: "org1",
  conversation_id: "conv1",
  channel_session_id: "sess1",
  media_url: "http://localhost:3030/api/files/abc.jpg",
  media_mime: "image/jpeg",
  media_storage_path: null as string | null,
  metadata: { raw_type: "image", push_name: "Maria Silva" } as Record<string, unknown>,

  body: null as string | null,
};


let rowNow: Record<string, unknown>;

let recordings: Record<string, unknown>[];
let anonymizeDuringDownload: boolean;
let downloadFailure: boolean;

let withoutSessionAndAnonymizeInReading: boolean;

const uploadMock = vi.fn();
const removeMock = vi.fn();
const rpcMock = vi.fn();

function anonymize() {
  Object.assign(rowNow, {
    body: BODY_ANONYMIZED,
    media_url: null,
    media_mime: null,
    media_storage_path: null,
    metadata: {},
  });
}

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => {
        if (table === "channel_sessions" && withoutSessionAndAnonymizeInReading) {
          anonymize();
          const empty = { maybeSingle: async () => ({ data: null, error: null }) };
          return { eq: () => ({ ...empty, eq: () => empty }) };
        }
        const row =
          table === "channel_sessions"
            ? { provider: "waha", waha_session_name: "default", meta_phone_number_id: null, zernio_account_id: null }
            : table === "conversations"
              ? { is_group: false }
              : { ...read };
        const end = { maybeSingle: async () => ({ data: row, error: null }) };
        return { eq: () => ({ ...end, eq: () => end }) };
      },
      update: (patch: Record<string, unknown>) => {
        const filters: [string, string, unknown][] = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chain: any = {
          eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), chain),
          neq: (c: string, v: unknown) => (filters.push(["neq", c, v]), chain),
          filter: (c: string, op: string, v: unknown) => (filters.push([op, c, v]), chain),
          select: () => chain,
          then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) => {
            const home = filters.every(([op, c, v]) => {
              const current = rowNow[c] ?? null;
              if (op === "eq") return current !== null && current === v;
              if (op === "neq") return current !== null && current !== v;
              if (op === "isdistinct") return current !== v;
              throw new Error(`filtro não emulado: ${op}`);
            });
            if (home) {
              recordings.push(patch);
              Object.assign(rowNow, patch);
            }
            return Promise.resolve({ data: home ? [{ id: "msg1" }] : [], error: null }).then(ok, failure);
          },
        };
        return chain;
      },
    }),
    storage: { from: () => ({ upload: uploadMock, remove: removeMock }) },
    rpc: rpcMock,
  }),
}));

vi.mock("@/lib/messaging/media/waha-source", () => ({
  fetchWahaMedia: vi.fn(async () => {
    if (anonymizeDuringDownload) anonymize();
    if (downloadFailure) throw new Error("waha_media_503");
    return { buffer: Buffer.from([1, 2, 3]), mime: "image/jpeg" };
  }),
}));

import { persistMessageMedia } from "@/workers/media-persist-worker";

function eventRow(attempts = 0) {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.persist_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts,
  };
}

describe("persistMessageMedia — LGPD: does not rewrite anonymized message midway", () => {
  beforeEach(() => {
    rowNow = { ...read, metadata: { ...read.metadata } };
    recordings = [];
    anonymizeDuringDownload = false;
    downloadFailure = false;
    withoutSessionAndAnonymizeInReading = false;
    uploadMock.mockReset().mockResolvedValue({ error: null });
    removeMock.mockReset().mockResolvedValue({ error: null });
    rpcMock.mockReset().mockResolvedValue({ error: null });
  });

  it("live message (body NULL) is recorded and the derivation is requested — control", async () => {
    const r = await persistMessageMedia(eventRow());
    expect(r.status, `detail=${r.detail}`).toBe("ok");
    expect(recordings).toHaveLength(1);
    expect(rowNow.media_storage_path).toBe("org1/conv1/msg1.jpg");
    expect(removeMock).not.toHaveBeenCalled();
    expect(rpcMock).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested" }),
    );
  });

  it("read → anonymize → write: no write, the newly uploaded object leaves the bucket, no derivation", async () => {
    anonymizeDuringDownload = true;

    const r = await persistMessageMedia(eventRow());

    expect(recordings).toEqual([]);
    expect(rowNow.metadata).toEqual({});
    expect(rowNow.media_storage_path).toBeNull();
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("message_redacted");
    expect(removeMock).toHaveBeenCalledWith(["org1/conv1/msg1.jpg"]);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reads → anonymizes → fails on last attempt: `failed` also does not rewrite the metadata", async () => {
    anonymizeDuringDownload = true;
    downloadFailure = true;

    const r = await persistMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    expect(recordings).toEqual([]);
    expect(rowNow.metadata).toEqual({});
  });

  it("failed last attempt with live message mark `failed` — control", async () => {
    downloadFailure = true;
    const r = await persistMessageMedia(eventRow(4));
    expect(r.status).toBe("error");
    expect(recordings).toHaveLength(1);
    expect(rowNow.metadata).toMatchObject({ media_status: "failed" });
  });

  it("channel without input media, anonymized in the middle: `skipped` does not rewrite the metadata", async () => {
    withoutSessionAndAnonymizeInReading = true;

    const r = await persistMessageMedia(eventRow());

    expect(r.detail).toBe("canal_sem_midia_de_entrada");
    expect(recordings).toEqual([]);
    expect(rowNow.metadata).toEqual({});
  });
});
