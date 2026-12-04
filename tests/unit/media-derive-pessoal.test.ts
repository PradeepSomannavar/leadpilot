import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadMock = vi.fn();
const storageFromMock = vi.fn(() => ({ download: downloadMock }));
const updateEqMock = vi.fn();
const updateFilterMock = vi.fn();
const inboxInsertMock = vi.fn();

const tablesConsulted: string[] = [];

type Row = Record<string, unknown> | null;

let message: Record<string, unknown> = {};
let conversation: Row = null;
let contact: Row = null;
let errorOfConversation: { message: string } | null = null;
let errorContact: { message: string } | null = null;
let errorInUpdate: { message: string } | null = null;

function rowOf(table: string): { data: Row; error: { message: string } | null } {
  switch (table) {
    case "messages":
      return { data: message, error: null };
    case "conversations":
      return { data: conversation, error: errorOfConversation };
    case "contacts":
      return { data: contact, error: errorContact };
    case "ai_agent_versions":


      return { data: { id: "versao-1" }, error: null };
    default:
      return { data: null, error: null };
  }
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      tablesConsulted.push(table);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => rowOf(table),
        single: async () => rowOf(table),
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
              filter: () => chain,
              select: () => chain,
              then: (onFulfilled: (v: unknown) => void, onRejected?: (e: unknown) => void) => {
                const p = Promise.resolve({
                  data: errorInUpdate ? null : [{ id: message.id }],
                  error: errorInUpdate,
                });
                return p.then(onFulfilled, onRejected);
              },
            },
            { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain) },
          );
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: conversation ? [conversation] : [], error: null }).then(resolve),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
      });
      return chain;
    },
    storage: { from: storageFromMock },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "transcrição da nota de voz"),
}));

vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openai",
    apiKey: "chave-da-organizacao",
    origemDaChave: "credencial_da_organizacao",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
    baseUrl: null,
  })),
}));



vi.mock("@/lib/escalacao/handoff-tecnico", () => ({
  reagirAConclusaoDeDerivacao: vi.fn(async () => {}),
}));
vi.mock("@/workers/media-derive-worker.pedidos", () => ({
  avaliarPedidosFalados: vi.fn(async () => {}),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { deriveMediaText } from "@/lib/messaging/media/derive";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { reagirAConclusaoDeDerivacao } from "@/lib/escalacao/handoff-tecnico";

const TYPES = ["audio", "image", "video", "document"] as const;
const MIME: Record<(typeof TYPES)[number], string> = {
  audio: "audio/ogg",
  image: "image/jpeg",
  video: "video/mp4",
  document: "application/pdf",
};

function event() {
  return {
    id: "ev-3592",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

beforeEach(() => {
  downloadMock
    .mockReset()
    .mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
  storageFromMock.mockClear();
  updateEqMock.mockReset();
  updateFilterMock.mockReset();
  inboxInsertMock.mockReset();
  tablesConsulted.length = 0;
  errorOfConversation = null;
  errorContact = null;
  errorInUpdate = null;
  message = {
    id: "msg1",
    organization_id: "org1",
    conversation_id: "conv1",
    type: "audio",
    media_mime: "audio/ogg",
    media_storage_path: "org1/conv1/msg1.ogg",
    media_derived_status: null,
    metadata: {},
    direction: "inbound",
    sent_via: "waha",
    created_at: "2026-10-27T12:00:00.000Z",
  };
  conversation = { contact_id: "contato-1" };
  contact = { is_personal: false };
  vi.mocked(deriveMediaText).mockClear();
  vi.mocked(resolveOrgLlmConfig).mockClear();
  vi.mocked(reagirAConclusaoDeDerivacao).mockClear();
});

describe("#3592 — personal contact media is not transcribed, described, or sent to the provider", () => {
  it.each(TYPES)(
    "Personal contact %s closes as dismissed, no download, credential or provider",
    async (type) => {
      contact = { is_personal: true };
      message.type = type;
      message.media_mime = MIME[type];

      const result = await deriveMessageMedia(event());

      expect(result).toEqual({
        consumer_key: "media_derive_v1",
        status: "skipped",
        detail: "contato pessoal",
      });

      expect(storageFromMock).not.toHaveBeenCalled();
      expect(downloadMock).not.toHaveBeenCalled();

      expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
      expect(deriveMediaText).not.toHaveBeenCalled();

      expect(tablesConsulted).not.toContain("ai_purpose_bindings");
      expect(tablesConsulted).not.toContain("ai_agent_versions");

      expect(updateEqMock).toHaveBeenCalledExactlyOnceWith({ media_derived_status: "skipped" });
      expect(updateEqMock.mock.calls[0]?.[0]).not.toHaveProperty("media_derived_text");
      expect(updateFilterMock.mock.calls).toEqual([
        ["id", "msg1"],
        ["organization_id", "org1"],
      ]);

      expect(inboxInsertMock).not.toHaveBeenCalled();
      expect(reagirAConclusaoDeDerivacao).not.toHaveBeenCalled();
    },
  );

  it.each(TYPES)(
    "NORMAL contact %s continues to drift — the cutoff is from the brand, not the type",
    async (type) => {
      contact = { is_personal: false };
      message.type = type;
      message.media_mime = MIME[type];

      const result = await deriveMessageMedia(event());

      expect(result).toEqual({ consumer_key: "media_derive_v1", status: "ok" });
      expect(downloadMock).toHaveBeenCalledTimes(1);
      expect(resolveOrgLlmConfig).toHaveBeenCalled();
      expect(deriveMediaText).toHaveBeenCalledWith(type, expect.anything(), MIME[type], expect.anything());
      expect(updateEqMock).toHaveBeenCalledWith(
        expect.objectContaining({ media_derived_text: "transcrição da nota de voz", media_derived_status: "ready" }),
      );
    },
  );

  it("message conversation does not belong to this organization: the contact is not consulted", async () => {
    conversation = null;
    const result = await deriveMessageMedia(event());

    expect(result).toEqual({ consumer_key: "media_derive_v1", status: "ok" });
    expect(tablesConsulted).toContain("conversations");
    expect(tablesConsulted).not.toContain("contacts");
  });

  it.each(["conversa", "contato"] as const)(
    "fails to read who owns it (%s) DOES NOT spend token: returns error and does not download",
    async (where) => {
      const externo = "detalhe-interno-do-banco-que-nao-deve-vazar";
      if (where === "conversa") errorOfConversation = { message: externo };
      else errorContact = { message: externo };

      const result = await deriveMessageMedia(event());

      expect(result).toEqual({
        consumer_key: "media_derive_v1",
        status: "error",
        detail: "personal_check_failed",
      });
      expect(JSON.stringify(result)).not.toContain(externo);
      expect(storageFromMock).not.toHaveBeenCalled();
      expect(downloadMock).not.toHaveBeenCalled();
      expect(resolveOrgLlmConfig).not.toHaveBeenCalled();
      expect(deriveMediaText).not.toHaveBeenCalled();

      expect(updateEqMock).not.toHaveBeenCalled();
    },
  );

  it("personal message already derived before repair is not downgraded to skipped", async () => {
    contact = { is_personal: true };
    message.media_derived_status = "ready";

    const result = await deriveMessageMedia(event());

    expect(result).toEqual({
      consumer_key: "media_derive_v1",
      status: "skipped",
      detail: "already derived",
    });


    expect(updateEqMock).not.toHaveBeenCalled();
    expect(downloadMock).not.toHaveBeenCalled();
    expect(tablesConsulted).toEqual(["messages"]);
  });
});
