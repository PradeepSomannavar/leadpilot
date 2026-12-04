import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/voz/sintetizar", () => ({
  sintetizarVoz: vi.fn(async (input: { texto: string }) => ({
    audio: Buffer.from("audio-fake"),
    mimeType: "audio/mpeg",
    caracteres: input.texto.length,
  })),
}));

import { sintetizarVoz } from "@/lib/ai/voz/sintetizar";
import { resolverCaminhoDeVoz, VozLedgerTerminalError } from "@/lib/agent-engine/edge/crm/send-voice";
import type { LedgerStore, Row } from "@/lib/agent-engine/edge/crm/send-ledger";

function storeInMemory(rowInitial?: Partial<Row>): LedgerStore & { linha: () => Row | null } {
  let row: Row | null = rowInitial
    ? { id: "ledger-1", status: "requested", crm_message_id: null, media_storage_path: null, ...rowInitial }
    : null;
  return {
    linha: () => row,
    async create(i, hash) {
      if (row) throw { code: "23505" };
      row = { id: "ledger-1", status: "requested", crm_message_id: null, media_storage_path: null };
      void i;
      void hash;
      return row.id;
    },
    async find() {
      return row;
    },
    async rotate(iLocal, hashLocal) {
      row = { id: "ledger-2", status: "requested", crm_message_id: null, media_storage_path: null };
      return row.id;
    },
    async message() {
      return null;
    },
    async update() {},
    async setMediaPath(org, key, path) {
      if (!row) throw new Error("linha inexistente");
      row = { ...row, media_storage_path: row.media_storage_path ?? path };
      return row.media_storage_path!;
    },
  };
}

const identity = { tenantId: "org1", leadId: "contact1", jobId: "job1", seq: 1 };
const upload = vi.fn(async (audio: Buffer, mime: string) => "org1/conv1/voz-agente-job1-1.mp3");

describe("resolverCaminhoDeVoz", () => {
  it("first time: synthesize, upload and record the path", async () => {
    upload.mockClear();
    vi.mocked(sintetizarVoz).mockClear();
    const store = storeInMemory();
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "boa tarde, tudo certo com o pedido",
      voz: { apiKey: "sk", voiceId: "v1" },
      upload,
    });
    expect(r.sintetizouAgora).toBe(true);
    expect(r.mediaStoragePath).toBe("org1/conv1/voz-agente-job1-1.mp3");
    expect(sintetizarVoz).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(store.linha()?.media_storage_path).toBe("org1/conv1/voz-agente-job1-1.mp3");
  });

  it("retry with the SAME requested line and path already recorded: reuse, do not synthesize again", async () => {
    upload.mockClear();
    vi.mocked(sintetizarVoz).mockClear();
    const store = storeInMemory({ status: "requested", media_storage_path: "ja-existe.mp3" });
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "boa tarde, tudo certo com o pedido",
      voz: { apiKey: "sk", voiceId: "v1" },
      upload,
    });
    expect(r.sintetizouAgora).toBe(false);
    expect(r.mediaStoragePath).toBe("ja-existe.mp3");
    expect(sintetizarVoz).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it("retry of a voice note in opus (.ogg): reuse with the opus tag, not audio/mpeg", async () => {
    vi.mocked(sintetizarVoz).mockClear();
    const store = storeInMemory({ status: "requested", media_storage_path: "org1/conv1/voz-agente-job1-1.ogg" });
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "boa tarde, tudo certo com o pedido",
      voz: { apiKey: "sk", voiceId: "v1", formato: "ogg_opus" },
      upload,
    });
    expect(r.sintetizouAgora).toBe(false);
    expect(r.mimeType).toBe("audio/ogg;codecs=opus");
    expect(sintetizarVoz).not.toHaveBeenCalled();
  });

  it("retrying an mp3 remains audio/mpeg", async () => {
    const store = storeInMemory({ status: "requested", media_storage_path: "ja-existe.mp3" });
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "boa tarde, tudo certo com o pedido",
      voz: { apiKey: "sk", voiceId: "v1" },
      upload,
    });
    expect(r.mimeType).toBe("audio/mpeg");
  });

  it("retry with the requested line but WITHOUT path (crash between synthesize and record): synthesize now", async () => {
    upload.mockClear();
    vi.mocked(sintetizarVoz).mockClear();
    const store = storeInMemory({ status: "requested", media_storage_path: null });
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "boa tarde",
      voz: { apiKey: "sk", voiceId: "v1" },
      upload,
    });
    expect(r.sintetizouAgora).toBe(true);
    expect(sintetizarVoz).toHaveBeenCalledTimes(1);
  });

  it("FAILED line (previous logical attempt failed): rotates and synthesizes again, never reuses the old path", async () => {
    upload.mockClear();
    vi.mocked(sintetizarVoz).mockClear();
    const store = storeInMemory({ status: "failed", media_storage_path: "audio-da-tentativa-anterior.mp3" });
    const r = await resolverCaminhoDeVoz({
      store,
      identidade: identity,
      textoFalado: "texto revisado desta vez",
      voz: { apiKey: "sk", voiceId: "v1" },
      upload,
    });
    expect(r.sintetizouAgora).toBe(true);
    expect(r.mediaStoragePath).not.toBe("audio-da-tentativa-anterior.mp3");
    expect(store.linha()?.id).toBe("ledger-2");
  });

  it("ACCEPTED line (already sent): refuses to synthesize — VoiceLedgerTerminalError", async () => {
    const store = storeInMemory({ status: "accepted", crm_message_id: "msg1" });
    await expect(
      resolverCaminhoDeVoz({
        store,
        identidade: identity,
        textoFalado: "x",
        voz: { apiKey: "sk", voiceId: "v1" },
        upload,
      }),
    ).rejects.toThrow(VozLedgerTerminalError);
  });

  it("VETOED line (opt-out): refuses to synthesize", async () => {
    const store = storeInMemory({ status: "vetoed" });
    await expect(
      resolverCaminhoDeVoz({
        store,
        identidade: identity,
        textoFalado: "x",
        voz: { apiKey: "sk", voiceId: "v1" },
        upload,
      }),
    ).rejects.toThrow(VozLedgerTerminalError);
  });
});
