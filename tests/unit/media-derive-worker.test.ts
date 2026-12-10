import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadMock = vi.fn();
const storageFromMock = vi.fn(() => ({ download: downloadMock }));
const updateEqMock = vi.fn();
const updateFilterMock = vi.fn();
let updateError: { message: string } | null = null;
let updateRejection: Error | null = null;
const messageRow = {
  id: "msg1",
  organization_id: "org1",
  type: "audio" as string,
  media_mime: "audio/ogg",
  media_storage_path: "org1/conv1/msg1.ogg" as string | null,
  media_derived_status: null as string | null,
};

let bindingOfView: { provider: string; model_id: string; credential_id: string | null } | null = null;

const noticeOpenInCentral: Record<string, unknown> | null = null;


let agentWithVideo: Record<string, unknown> | null = { id: "v1" };
const inboxInsertMock = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rowLocal =
        table === "ai_purpose_bindings"
          ? bindingOfView
          : table === "agent_inbox_items"
            ? noticeOpenInCentral
            : table === "ai_agent_versions"
              ? agentWithVideo
              : messageRow;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: rowLocal, error: null }),
        single: async () => ({ data: rowLocal, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (table === "agent_inbox_items") inboxInsertMock(row);
          return { error: null };
        },
        update: (patch: Record<string, unknown>) => {
          updateEqMock(patch);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = new Proxy(
            {
              eq: (column: string, value: unknown) => {
                updateFilterMock(column, value);
                return chain;
              },
              neq: () => chain,
              select: () => chain,
              then: (onFulfilled: (v: unknown) => void, onRejected?: (e: unknown) => void) => {
                const p = updateRejection
                  ? Promise.reject(updateRejection)
                  : Promise.resolve({ data: [messageRow], error: updateError });
                return p.then(onFulfilled, onRejected);
              },
            },
            { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain) },
          );
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: rowLocal ? [rowLocal] : [], error: null }).then(resolve),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) =>
          prop in target ? target[prop as keyof typeof target] : () => chain,
      });
      return chain;
    },
    storage: { from: storageFromMock },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "transcrição do áudio real"),
}));



vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openai",
    apiKey: "sk-test",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
    baseUrl: null,
  })),
}));

import { deriveMessageMedia, UNREAD_MARKER as MARCADOR_NAO_LIDA } from "@/workers/media-derive-worker";
import { deriveMediaText } from "@/lib/messaging/media/derive";
import { TECHNICAL_DETAIL } from "@/lib/event-log/dead-letter-event-notice";
import { resolveOrgLlmConfig, type OrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { logger } from "@/lib/logger";

function configResolved(over: Partial<OrgLlmConfig> = {}): OrgLlmConfig {
  return {
    provider: "openai",
    apiKey: "sk-test",
    origemDaChave: "credencial_da_organizacao",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,


    baseUrl: null,
    ...over,
  };
}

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

describe("deriveMessageMedia", () => {
  beforeEach(() => {
    downloadMock.mockReset().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
    storageFromMock.mockClear();
    updateEqMock.mockReset();
    updateFilterMock.mockReset();
    updateError = null;
    updateRejection = null;
    inboxInsertMock.mockReset();
    messageRow.media_derived_status = null;
    messageRow.type = "audio";
    messageRow.media_storage_path = "org1/conv1/msg1.ogg";
    agentWithVideo = { id: "v1" };
    bindingOfView = null;
    messageRow.media_mime = "audio/ogg";
    vi.mocked(resolveOrgLlmConfig).mockReset().mockResolvedValue(configResolved());
    vi.mocked(deriveMediaText).mockReset().mockResolvedValue("transcrição do áudio real");
  });

  it("uses view binding when the organization does not have a default credential (#1591)", async () => {
    messageRow.type = "image";
    messageRow.media_mime = "image/jpeg";
    bindingOfView = { provider: "openai", model_id: "gpt-4o", credential_id: "cred-vision" };


    vi.mocked(resolveOrgLlmConfig).mockImplementation(async (pool, cfg, org_Id, override) => {
      if (override?.credentialId === "cred-vision") {
        return configResolved({ apiKey: "sk-vision", defaultModel: "gpt-4o" });
      }
      throw new Error("Nenhuma credencial padrão encontrada para a organização");
    });

    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("ok");
    expect(resolveOrgLlmConfig).toHaveBeenCalledTimes(1);
    expect(resolveOrgLlmConfig).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "org1",
      { provider: "openai", credentialId: "cred-vision" },
    );
    expect(deriveMediaText).toHaveBeenCalledWith(
      "image",
      expect.anything(),
      "image/jpeg",
      expect.anything(),
    );
  });

  it("download media, derive and burn ready", async () => {
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_text: "transcrição do áudio real", media_derived_status: "ready" }),
    );
  });

  it.each(["audio", "image", "document", "video"])(
    "refuses path from another organization before privileged effects (%s)",
    async (type) => {
      messageRow.type = type;
      messageRow.media_storage_path = "org2/conversa-alheia/arquivo-privado.ogg";
      const result = await deriveMessageMedia(eventRow());
      expect(downloadMock).not.toHaveBeenCalled();
      expect(storageFromMock).not.toHaveBeenCalled();
      expect(deriveMediaText).not.toHaveBeenCalled();
      expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
      expect(updateEqMock).toHaveBeenCalledExactlyOnceWith({ media_derived_status: "skipped" });
      expect(updateFilterMock.mock.calls).toEqual([["id", "msg1"], ["organization_id", "org1"]]);
      expect(inboxInsertMock).not.toHaveBeenCalled();
      expect(result).toEqual({
        consumer_key: "media_derive_v1",
        status: "skipped",
        detail: "invalid_media_path",
      });
    },
  );

  it.each([
    "org11/conversa/arquivo.ogg",
    "org1/../org2/arquivo.ogg",
    "org1/conversa/%2e%2e/arquivo.ogg",
    "org1/conversa\\arquivo.ogg",
    "org1//arquivo.ogg",
    "org1/conversa/arquivo.ogg?download=1",
    "org1/conversa/arquivo.ogg#fragmento",
    "org1/conversa/arquivo.ogg ",
  ])("mark only skipped for ambiguous path, without downloading: %s", async (path) => {
    messageRow.media_storage_path = path;
    const result = await deriveMessageMedia(eventRow());
    expect(downloadMock).not.toHaveBeenCalled();
    expect(storageFromMock).not.toHaveBeenCalled();
    expect(deriveMediaText).not.toHaveBeenCalled();
    expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledExactlyOnceWith({ media_derived_status: "skipped" });
    expect(updateFilterMock.mock.calls).toEqual([["id", "msg1"], ["organization_id", "org1"]]);
    expect(inboxInsertMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      consumer_key: "media_derive_v1", status: "skipped", detail: "invalid_media_path",
    });
  });

  it.each(["error", "rejection"])("failure to mark skipped returns error without echoing the external cause (%s)", async (failure) => {
    messageRow.media_storage_path = "org2/conversa-alheia/arquivo-privado.ogg";
    const externo = "conteudo-externo-que-nao-deve-aparecer";
    if (failure === "error") updateError = { message: externo };
    else updateRejection = new Error(externo);
    const notice = vi.spyOn(logger, "warn");
    const error = vi.spyOn(logger, "error");
    try {
      const result = await deriveMessageMedia(eventRow());
      expect(result).toEqual({ consumer_key: "media_derive_v1", status: "error", detail: "skip_status_update_failed" });
      expect(JSON.stringify(result)).not.toContain(externo);
      expect(updateEqMock).toHaveBeenCalledExactlyOnceWith({ media_derived_status: "skipped" });
      expect(updateFilterMock.mock.calls).toEqual([["id", "msg1"], ["organization_id", "org1"]]);
      expect(downloadMock).not.toHaveBeenCalled();
      expect(storageFromMock).not.toHaveBeenCalled();
      expect(deriveMediaText).not.toHaveBeenCalled();
      expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
      expect(inboxInsertMock).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      notice.mockRestore();
      error.mockRestore();
    }
  });

  it.each([null, ""])("preserves markSkipped for pathless media (%s)", async (path) => {
    messageRow.media_storage_path = path;
    const result = await deriveMessageMedia(eventRow());
    expect(downloadMock).not.toHaveBeenCalled();
    expect(storageFromMock).not.toHaveBeenCalled();
    expect(deriveMediaText).not.toHaveBeenCalled();
    expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledExactlyOnceWith({ media_derived_status: "skipped" });
    expect(updateFilterMock.mock.calls).toEqual([["id", "msg1"], ["organization_id", "org1"]]);
    expect(result).toEqual({
      consumer_key: "media_derive_v1", status: "skipped", detail: "no media",
    });
  });

  it("preserves legitimate path without requiring talk folder and ignores payload org", async () => {
    messageRow.type = "document";
    messageRow.media_mime = "application/pdf";
    messageRow.media_storage_path = "org1/proposta.pdf";
    const event = eventRow();
    const result = await deriveMessageMedia({
      ...event,
      payload: { ...event.payload, organization_id: "org2" },
    });
    expect(result.status).toBe("ok");
    expect(downloadMock).toHaveBeenCalledExactlyOnceWith("org1/proposta.pdf");
    expect(deriveMediaText).toHaveBeenCalledOnce();
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_status: "ready" }),
    );
  });

  it("skip if already derived (idempotence)", async () => {
    messageRow.media_derived_status = "ready";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(deriveMediaText).not.toHaveBeenCalled();
  });

  it("type without derivative (sticker) → skipped without downloading", async () => {
    messageRow.type = "sticker";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("video with playback off (default) → records skipped, without downloading", async () => {
    messageRow.type = "video";
    agentWithVideo = null;
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(downloadMock).not.toHaveBeenCalled();
    expect(updateEqMock).toHaveBeenCalledWith({ media_derived_status: "skipped" });
  });

  it("message without file in storage → writes skipped", async () => {
    messageRow.media_storage_path = null;
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(updateEqMock).toHaveBeenCalledWith({ media_derived_status: "skipped" });
  });

  it("error in derivation marks failed in last attempt", async () => {
    vi.mocked(deriveMediaText).mockRejectedValue(new Error("transcription_503"));
    const r = await deriveMessageMedia(eventRow(4));
    expect(r.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_status: "failed" }),
    );
  });

  it("permanent failure delivers the unread media marker to the agent", async () => {
    messageRow.type = "document";
    messageRow.media_mime = "application/pdf";
    vi.mocked(deriveMediaText).mockRejectedValue(
      new Error("pdfjs-dist extracted no text (possibly image-only PDF)"),
    );

    await deriveMessageMedia(eventRow(4));

    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({
        media_derived_text: MARCADOR_NAO_LIDA,
        media_derived_status: "failed",
      }),
    );
  });

  describe("permanent failure notifies the Central", () => {
    const REFUSAL_DO_PROVIDER =
      "The model `claude-sonnet-5` does not exist or you do not have access to it.";

    it("in the last attempt it opens `midia_nao_lida` with the provider phrase", async () => {
      messageRow.type = "image";
      messageRow.media_mime = "image/jpeg";
      vi.mocked(deriveMediaText).mockRejectedValue(new Error(REFUSAL_DO_PROVIDER));

      await deriveMessageMedia(eventRow(4));

      expect(inboxInsertMock, "falhou de vez e não avisou ninguém").toHaveBeenCalledTimes(1);
      const notice = inboxInsertMock.mock.calls[0]![0] as Record<string, unknown>;
      expect(notice).toMatchObject({
        organization_id: "org1",
        kind: "midia_nao_lida",
        severity: "warn",
      });


      expect(String(notice.body)).toContain("claude-sonnet-5");

      expect(String(notice.title)).toContain("imagem");
      expect(String(notice.body)).toContain("The file's content didn't reach the agent.");
      expect(String(notice.body)).toContain("From the next message on it knows there was a file it couldn't read, and replies saying so instead of guessing what was in it.");


      const body = String(notice.body);
      const label = body.indexOf(TECHNICAL_DETAIL);
      expect(label, "a frase do provedor sem o rótulo de detalhe técnico").toBeGreaterThan(0);
      expect(body.slice(0, label)).not.toContain("does not exist");
      expect(body.slice(label)).toContain(REFUSAL_DO_PROVIDER);
    });

    it("attempt that WILL try again does not warn (control)", async () => {


      messageRow.type = "image";
      vi.mocked(deriveMediaText).mockRejectedValue(new Error(REFUSAL_DO_PROVIDER));

      await deriveMessageMedia(eventRow(0));

      expect(inboxInsertMock, "avisou antes de desistir").not.toHaveBeenCalled();
    });

    it("derivation that works does not warn anything (control)", async () => {
      await deriveMessageMedia(eventRow(4));
      expect(inboxInsertMock).not.toHaveBeenCalled();
    });
  });
});
