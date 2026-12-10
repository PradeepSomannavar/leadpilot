import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Canais from "@/lib/channels";

const { updateEqMock, uploadMock, rpcMock, loggerWarnMock } = vi.hoisted(() => ({
  updateEqMock: vi.fn(),
  uploadMock: vi.fn(),
  rpcMock: vi.fn(),
  loggerWarnMock: vi.fn(),
}));

const messageRow: Record<string, unknown> = {
  id: "msg1",
  organization_id: "org1",
  conversation_id: "conv1",
  channel_session_id: "s1",
  media_url: "http://localhost:3030/api/files/abc.ogg",
  media_mime: "audio/ogg",
  media_storage_path: null as string | null,
  metadata: { raw_type: "audio" } as Record<string, unknown> | null,
};

const conversationRow = { is_group: false };
let conversationReadError: { message: string } | null = null;

let channelWithoutMedia = false;

vi.mock("@/lib/logger", () => ({
  logger: { warn: (...a: unknown[]) => loggerWarnMock(...a), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => {
        if (table === "conversations") {
          return {
            eq: () => ({
              eq: () => ({
                maybeSingle: async () =>
                  conversationReadError
                    ? { data: null, error: conversationReadError }
                    : { data: conversationRow, error: null },
              }),
            }),
          };
        }
        const row = table === "channel_sessions" ? sessionRow : messageRow;
        const resolvido = { maybeSingle: async () => ({ data: row, error: null }) };
        return { eq: () => ({ ...resolvido, eq: () => resolvido }) };
      },
      update: (patch: Record<string, unknown>) => {
        updateEqMock(patch);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chain: any = {
          eq: () => chain,
          filter: () => chain,
          select: () => chain,
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: "msg1" }], error: null }).then(ok),
        };
        return chain;
      },
    }),
    storage: { from: () => ({ upload: uploadMock }) },
    rpc: rpcMock,
  }),
}));

const sessionRow = {
  provider: "waha",
  waha_session_name: "default",
  meta_phone_number_id: null,
  zernio_account_id: null,
};

vi.mock("@/lib/messaging/media/waha-source", () => ({
  fetchWahaMedia: vi.fn(),
}));

vi.mock("@/lib/channels", async (importOriginal) => {
  const original = await importOriginal<typeof Canais>();
  return {
    ...original,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getAdapter: ((p: any) => (channelWithoutMedia ? {} : original.getAdapter(p))) as typeof original.getAdapter,
  };
});

import { persistMessageMedia } from "@/workers/media-persist-worker";
import { fetchWahaMedia } from "@/lib/messaging/media/waha-source";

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


function lastRecording(): Record<string, unknown> {
  const call = updateEqMock.mock.calls.at(-1);
  expect(call, "o worker não gravou nada em `messages`").toBeDefined();
  return call![0] as Record<string, unknown>;
}

describe("media_derived_status is never null when no one else will try (#2171)", () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    updateEqMock.mockReset();
    rpcMock.mockReset().mockResolvedValue({ error: null });
    loggerWarnMock.mockReset();
    messageRow.media_storage_path = null;
    messageRow.metadata = { raw_type: "audio" };
    conversationRow.is_group = false;
    conversationReadError = null;
    channelWithoutMedia = false;
    vi.mocked(fetchWahaMedia).mockReset().mockResolvedValue({
      buffer: Buffer.from([1, 2, 3]),
      mime: "audio/ogg",
    });
  });

  it("download that fails on the LAST attempt writes failed WITH reason, not null", async () => {
    vi.mocked(fetchWahaMedia).mockRejectedValue(new Error("waha_media_503"));

    const r = await persistMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    const recorded = lastRecording();
    expect(recorded.media_derived_status, "a linha ficaria nula para sempre").toBe("failed");
    const metadata = recorded.metadata as Record<string, unknown>;
    expect(String(metadata.media_derived_motivo ?? ""), "faltou o motivo do failed").toMatch(/waha_media_503/);
  });

  it("upload that fails on the LAST attempt also records failed with reason", async () => {
    uploadMock.mockResolvedValue({ error: { message: "bucket unreachable" } });

    await persistMessageMedia(eventRow(4));

    const recorded = lastRecording();
    expect(recorded.media_derived_status).toBe("failed");
    const metadata = recorded.metadata as Record<string, unknown>;
    expect(String(metadata.media_derived_motivo ?? "")).toMatch(/bucket unreachable/);
  });

  it("emit of the failed derivation records failure with reason (the derivation will never be requested)", async () => {
    rpcMock.mockResolvedValue({ error: { message: "emit recusado" } });

    const r = await persistMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    const recorded = lastRecording();
    expect(recorded.media_derived_status, "o evento nunca saiu: ninguém vai derivar").toBe("failed");
    const metadata = recorded.metadata as Record<string, unknown>;
    expect(String(metadata.media_derived_motivo ?? "")).toMatch(/emit recusado/);

    expect(metadata.media_status).toBe("stored");
  });

  it("reading of is_group that fails writes failed with reason (the derivation is left out)", async () => {
    conversationReadError = { message: "conexão recusada" };

    await persistMessageMedia(eventRow());

    const recorded = lastRecording();
    expect(recorded.media_derived_status).toBe("failed");
    const metadata = recorded.metadata as Record<string, unknown>;
    expect(String(metadata.media_derived_motivo ?? "")).toMatch(/conexão recusada/);
    expect(metadata.media_status).toBe("stored");
  });

  it("channel that doesn't know how to download input media records skipped for a reason (nothing else will be tried)", async () => {
    channelWithoutMedia = true;

    const r = await persistMessageMedia(eventRow());

    expect(r.status).toBe("skipped");
    const recorded = lastRecording();
    expect(recorded.media_derived_status, "sem a marca a linha ficaria nula para sempre").toBe("skipped");
    const metadata = recorded.metadata as Record<string, unknown>;
    expect(String(metadata.media_derived_motivo ?? "")).toMatch(/incoming media download|media/);
  });

  it("control: attempt that will STILL try again remains null (nothing is decided too soon)", async () => {
    vi.mocked(fetchWahaMedia).mockRejectedValue(new Error("waha_media_503"));

    const r = await persistMessageMedia(eventRow(1));

    expect(r.status).toBe("error");
    expect(updateEqMock, "gravação antes da última tentativa mudaria o sentido do nulo").not.toHaveBeenCalled();
  });
});
