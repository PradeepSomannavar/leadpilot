import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";
import type * as ModuloDaLeitura from "@/lib/messaging/media/leitura-adiada";

const uploadMock = vi.fn();
const updateEqMock = vi.fn();
const rpcMock = vi.fn();
const messageRow = {
  id: "msg1",
  organization_id: "org1",
  conversation_id: "conv1",
  channel_session_id: "channel1",


  type: undefined as string | undefined,
  media_url: "http://localhost:3030/api/files/abc.jpg" as string | null,
  media_mime: "image/jpeg",
  media_storage_path: null as string | null,
  metadata: { raw_type: "image" } as Record<string, unknown>,
};



const reader = vi.hoisted(() => ({
  knob: "always",
  haLeitorMock: vi.fn(async (...argsLocal: unknown[]) => true),
  pool: { query: async () => ({ rows: [] }) },
  falhaNaTrava: false,
  redigidaNaTrava: false,
}));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEnv>();
  return {
    env: {
      ...real.env,
      get MEDIA_VISION_WITHOUT_READER() {
        return reader.knob;
      },
    },
  };
});
vi.mock("@/lib/messaging/media/leitura-adiada", async (importOriginal) => ({
  ...(await importOriginal<typeof ModuloDaLeitura>()),
  hasDescriptionReader: (...args: unknown[]) => reader.haLeitorMock(...args),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => reader.pool }));



const conversationRow = { is_group: false };
let conversationReadError: { message: string } | null = null;
let sessionReadError: { message: string } | null = null;
let sessionExists = true;
const loggerWarnMock = vi.fn();

vi.mock("@/lib/logger", () => ({
  logger: { warn: (...args: unknown[]) => loggerWarnMock(...args), error: vi.fn(), info: vi.fn() },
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
        const resolvido = {
          maybeSingle: async () => table === "channel_sessions"
            ? { data: sessionReadError || !sessionExists ? null : sessionRow, error: sessionReadError }
            : { data: messageRow, error: null },
        };
        return { eq: () => ({ ...resolvido, eq: () => resolvido }) };
      },
      update: (patch: Record<string, unknown>) => {
        updateEqMock(patch);
        const inLock = patch.media_derived_status === "skipped";
        const failure = reader.falhaNaTrava && inLock;

        const rows = reader.redigidaNaTrava && inLock ? [] : [{ id: "msg1" }];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chain: any = {
          eq: () => chain,
          filter: () => chain,
          select: async () =>
            failure ? { data: null, error: { message: "conexão caiu" } } : { data: rows, error: null },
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
  fetchWahaMedia: vi.fn(async () => ({ buffer: Buffer.from([1, 2, 3]), mime: "image/jpeg" })),
}));

import { persistMessageMedia } from "@/workers/media-persist-worker";
import { fetchWahaMedia } from "@/lib/messaging/media/waha-source";
import { isDeferWithoutReaderEnabled, NO_READER_REASON } from "@/lib/messaging/media/leitura-adiada";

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

describe("persistMessageMedia", () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    updateEqMock.mockReset();
    rpcMock.mockReset().mockResolvedValue({ error: null });
    messageRow.media_storage_path = null;
    messageRow.media_url = "http://localhost:3030/api/files/abc.jpg";
    messageRow.metadata = { raw_type: "image" };
    messageRow.type = undefined;
    reader.knob = "always";
    reader.haLeitorMock.mockReset().mockResolvedValue(true);
    reader.falhaNaTrava = false;
    conversationRow.is_group = false;
    conversationReadError = null;
    sessionReadError = null;
    sessionExists = true;
    loggerWarnMock.mockReset();
    vi.mocked(fetchWahaMedia).mockReset().mockResolvedValue({
      buffer: Buffer.from([1, 2, 3]),
      mime: "image/jpeg",
    });
  });

  it("download, upload to the bucket and update the message", async () => {
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(uploadMock).toHaveBeenCalledWith(
      "org1/conv1/msg1.jpg",
      expect.any(Buffer),
      expect.objectContaining({ contentType: "image/jpeg", upsert: true }),
    );
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_storage_path: "org1/conv1/msg1.jpg",
        media_size_bytes: 3,
        metadata: expect.objectContaining({ media_status: "stored" }),
      }),
    );
    expect(rpcMock).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested", p_entity_id: "msg1" }),
    );
  });

  it("1:1 (control): persists AND asks for derivation", async () => {
    conversationRow.is_group = false;
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(uploadMock).toHaveBeenCalled();
    expect(rpcMock).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested", p_entity_id: "msg1" }),
    );
  });

  it("imported history (#999): saves in storage but DOES NOT request derivation (no vision/paid transcription)", async () => {
    messageRow.metadata = { raw_type: "image", historico_importado: "true" };
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(uploadMock).toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_storage_path: "org1/conv1/msg1.jpg",
        metadata: expect.objectContaining({ media_status: "stored", historico_importado: "true" }),
      }),
    );
    expect(rpcMock).not.toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested" }),
    );
  });

  it("group: persists but DOES NOT ask for derivation (AI does not serve groups)", async () => {
    conversationRow.is_group = true;
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(uploadMock).toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ media_status: "stored" }) }),
    );
    expect(rpcMock).not.toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested" }),
    );
  });

  it("error reading conversations.is_group: close CLOSED — DOES NOT ask for a derivation, warns with organization/conversation/cause", async () => {
    conversationReadError = { message: "conexão recusada" };
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(uploadMock).toHaveBeenCalled();

    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ media_status: "stored" }) }),
    );
    expect(rpcMock).not.toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_event_type: "media.derive_requested" }),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("media-persist"),
      expect.objectContaining({
        organization_id: "org1",
        conversation_id: "conv1",
        detail: "conexão recusada",
      }),
    );
  });

  it("media deleted by retention (#1534): skips with the real reason and does not download again", async () => {


    messageRow.media_url = null;
    messageRow.metadata = { raw_type: "image", media_status: "expired" };
    vi.mocked(fetchWahaMedia).mockClear();
    const result = await persistMessageMedia(eventRow());
    expect(result).toMatchObject({ status: "skipped", detail: "expired by retention" });
    expect(fetchWahaMedia).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("skip already persisted message (idempotency)", async () => {
    messageRow.media_storage_path = "org1/conv1/msg1.jpg";
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("skipped");
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("returns error on download failure with few attempts, without marking failed", async () => {
    vi.mocked(fetchWahaMedia).mockRejectedValue(new Error("waha_media_503"));
    const result = await persistMessageMedia(eventRow(1));
    expect(result.status).toBe("error");
    expect(updateEqMock).not.toHaveBeenCalled();
  });

  it("failure to read session allows retry without declaring channel has no media", async () => {
    sessionReadError = { message: "connection reset ao consultar a sessão" };
    const result = await persistMessageMedia(eventRow());

    expect(result).toMatchObject({ status: "error" });
    expect(result.detail).toContain(sessionReadError.message);
    expect(updateEqMock).not.toHaveBeenCalled();
    expect(fetchWahaMedia).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("last failure to read session marks failed before drain gives up", async () => {
    sessionReadError = { message: "connection reset ao consultar a sessão" };
    const result = await persistMessageMedia(eventRow(4));

    expect(result.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(expect.objectContaining({
      media_derived_status: "failed",
      metadata: expect.objectContaining({
        media_status: "failed",
        media_derived_motivo: expect.stringContaining(sessionReadError.message),
      }),
    }));
    expect(fetchWahaMedia).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("missing session without error continues to be channel without input media", async () => {
    sessionExists = false;
    const result = await persistMessageMedia(eventRow());

    expect(result).toMatchObject({ status: "skipped", detail: "canal_sem_midia_de_entrada" });
    expect(updateEqMock).toHaveBeenCalledWith(expect.objectContaining({ media_derived_status: "skipped" }));
    expect(fetchWahaMedia).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("the next attempt persists the media when the session read recovers", async () => {
    sessionReadError = { message: "connection reset ao consultar a sessão" };
    const first = await persistMessageMedia(eventRow());
    const writesDuringFailure = updateEqMock.mock.calls.slice();
    sessionReadError = null;
    const second = await persistMessageMedia(eventRow(1));

    expect(second.status).toBe("ok");
    expect(fetchWahaMedia).toHaveBeenCalledTimes(1);
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("emit_event", expect.objectContaining({
      p_event_type: "media.derive_requested",
      p_entity_id: "msg1",
    }));
    expect(first.status).toBe("error");
    expect(writesDuringFailure).toEqual([]);
  });

  it("mark failed when the download fails on the last attempt (drain dead-letter then)", async () => {
    vi.mocked(fetchWahaMedia).mockRejectedValue(new Error("waha_media_503"));
    const result = await persistMessageMedia(eventRow(4));
    expect(result.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ media_status: "failed" }) }),
    );
  });

  it("mark failed when the upload fails on the last attempt", async () => {
    uploadMock.mockResolvedValue({ error: { message: "bucket unreachable" } });
    const result = await persistMessageMedia(eventRow(4));
    expect(result.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ media_status: "failed" }) }),
    );
  });
});

describe("photo with reader only (MEDIA_VISION_WITHOUT_READER)", () => {
  const pediuDerivation = () =>
    rpcMock.mock.calls.some(
      ([name, args]) => name === "emit_event" && (args as { p_event_type?: string }).p_event_type === "media.derive_requested",
    );

  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    updateEqMock.mockReset();
    rpcMock.mockReset().mockResolvedValue({ error: null });
    loggerWarnMock.mockReset();
    messageRow.media_storage_path = null;
    messageRow.media_url = "http://localhost:3030/api/files/abc.jpg";
    messageRow.metadata = { raw_type: "image" };
    messageRow.type = "image";
    conversationRow.is_group = false;
    conversationReadError = null;
    sessionReadError = null;
    sessionExists = true;
    reader.knob = "defer";
    reader.haLeitorMock.mockReset().mockResolvedValue(false);
    reader.falhaNaTrava = false;
    reader.redigidaNaTrava = false;
  });

  it("company photo without reader: keep it, stay skipped with the brand and DO NOT ask for the vision", async () => {
    const result = await persistMessageMedia(eventRow());

    expect(result).toMatchObject({ status: "ok", detail: "leitura_adiada_sem_leitor" });
    expect(uploadMock).toHaveBeenCalled();
    expect(pediuDerivation(), "a visão paga foi pedida numa empresa sem leitor").toBe(false);
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_derived_status: "skipped",
        metadata: expect.objectContaining({
          media_status: "stored",
          derivacao_adiada: "sem_leitor",
          media_derived_motivo: NO_READER_REASON,
        }),
      }),
    );
  });

  it("the ruler is the ORGANIZATION: question with the pool and company id, nothing from the session", async () => {
    await persistMessageMedia(eventRow());
    expect(reader.haLeitorMock).toHaveBeenCalledTimes(1);
    expect(reader.haLeitorMock).toHaveBeenCalledWith(reader.pool, "org1");
  });

  it.each(["audio", "document", "video"])("control: %s without reader drifts as always", async (type) => {
    messageRow.type = type;
    await persistMessageMedia(eventRow());
    expect(pediuDerivation()).toBe(true);
    expect(reader.haLeitorMock).not.toHaveBeenCalled();
  });

  it("control: with reader, the photo drifts", async () => {
    reader.haLeitorMock.mockResolvedValue(true);
    await persistMessageMedia(eventRow());
    expect(pediuDerivation()).toBe(true);
  });

  it("control: the question to the bank failed — drifts (open failure) and warns", async () => {
    reader.haLeitorMock.mockRejectedValue(new Error("pool fora do ar"));
    await persistMessageMedia(eventRow());
    expect(pediuDerivation()).toBe(true);
    expect(loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("media-persist"),
      expect.objectContaining({ message_id: "msg1", detail: expect.stringContaining("pool fora do ar") }),
    );
  });

  it("control: recording of the lock itself failed — drift, otherwise the photo would never be requested again", async () => {
    reader.falhaNaTrava = true;
    const result = await persistMessageMedia(eventRow());
    expect(result.status).toBe("ok");
    expect(pediuDerivation()).toBe(true);
  });

  it("anonymized between upload and lock: skipped/message_redacted, same as sister branch, and no vision", async () => {
    reader.redigidaNaTrava = true;
    const result = await persistMessageMedia(eventRow());
    expect(result).toMatchObject({ status: "skipped", detail: "message_redacted" });
    expect(pediuDerivation()).toBe(false);
  });

  it.each(["always", "ALWAYS", " Always "])(
    "control: valve %j turns off the lock — drift without asking the bank",
    async (value) => {
      reader.knob = value;
      await persistMessageMedia(eventRow());
      expect(pediuDerivation()).toBe(true);
      expect(reader.haLeitorMock).not.toHaveBeenCalled();
    },
  );

  it.each(["", "defe", " DEFER "])(
    "knob %j (empty or crooked) remains in default: the lock remains on",
    async (value) => {
      reader.knob = value;
      const result = await persistMessageMedia(eventRow());
      expect(result).toMatchObject({ detail: "leitura_adiada_sem_leitor" });
      expect(pediuDerivation()).toBe(false);
    },
  );

  it("the installation default (lib/env.ts) is the lock ON: company photo without reader does not pay vision", async () => {
    const { env: real } = await vi.importActual<typeof ModuloDeEnv>("@/lib/env");
    expect(real.MEDIA_VISION_WITHOUT_READER).toBeDefined();
    expect(isDeferWithoutReaderEnabled(real.MEDIA_VISION_WITHOUT_READER)).toBe(true);

    reader.knob = real.MEDIA_VISION_WITHOUT_READER;
    const result = await persistMessageMedia(eventRow());
    expect(result).toMatchObject({ status: "ok", detail: "leitura_adiada_sem_leitor" });
    expect(pediuDerivation()).toBe(false);
    expect(isDeferWithoutReaderEnabled("always")).toBe(false);
  });
});
