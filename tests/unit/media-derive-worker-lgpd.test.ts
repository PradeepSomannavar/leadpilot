import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadMock = vi.fn();
const updateEqMock = vi.fn();

/** A linha que a mensagem tinha ANTES da anonimização (mídia presente). */
const messageRow = {
  id: "msg1",
  organization_id: "org1",
  type: "audio" as string,
  media_mime: "audio/ogg",
  media_storage_path: "org1/conv1/msg1.ogg" as string | null,
  media_derived_status: null as string | null,
  /** Nota de voz não tem legenda: a ingestão grava body NULL (`bodyOf`, lib/waha/ingest.ts). */
  body: null as string | null,
};

let bindingDeVisao: { provider: string; model_id: string; credential_id: string | null } | null = null;
let agenteComVideo: Record<string, unknown> | null = { id: "v1" };

let redigida: boolean;

/** Os filtros (coluna, valor) que o worker pôs no UPDATE final. */
let filtrosDoUpdate: [string, string, string][];

/** Os patches que o "banco" de fato aplicou (filtros casaram a linha atual). */
let gravacoesEfetivas: Record<string, unknown>[];

/** Emula o corpo sentinela que a anonimização grava na mensagem. */
const BODY_ANONIMIZADO = "[mensagem anonimizada]";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const linha =
        tabela === "ai_purpose_bindings"
          ? bindingDeVisao
          : tabela === "ai_agent_versions"
            ? agenteComVideo
            : messageRow;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: linha, error: null }),
        single: async () => ({ data: linha, error: null }),
        update: (patch: Record<string, unknown>) => {
          updateEqMock(patch);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = new Proxy(
            {
              eq: (c: string, v: string) => {
                filtrosDoUpdate.push(["eq", c, v]);
                return chain;
              },
              neq: (c: string, v: string) => {
                filtrosDoUpdate.push(["neq", c, v]);
                return chain;
              },
              filter: (c: string, op: string, v: string) => {
                filtrosDoUpdate.push([op, c, v]);
                return chain;
              },
              select: () => {
                filtrosDoUpdate.push(["select", "*", ""]);
                return chain;
              },
              then: (onFulfilled: (v: unknown) => void, onRejected?: (e: unknown) => void) => {
                // O "banco": a linha como está AGORA, e os filtros do worker
                // avaliados contra ela com a semântica de NULL do Postgres.
                const agora: Record<string, unknown> = {
                  ...messageRow,
                  body: redigida ? BODY_ANONIMIZADO : messageRow.body,
                };
                const casa = filtrosDoUpdate.every(([op, c, v]) => {
                  const atual = agora[c];
                  if (op === "eq") return atual !== null && atual === v;
                  if (op === "neq") return atual !== null && atual !== v;
                  if (op === "isdistinct") return atual !== v;
                  return true;
                });
                if (casa) gravacoesEfetivas.push(patch);
                const p = Promise.resolve({ data: casa ? [messageRow] : [], error: null });
                return p.then(onFulfilled, onRejected);
              },
            },
            { get: (alvo, prop) => (prop in alvo ? alvo[prop as keyof typeof alvo] : () => chain) },
          );
          return chain;
        },
      };
      // A leitura (select) devolve a linha ANTES da virada — é o estado que o
      // worker efetivamente leu no começo do fluxo.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (alvo, prop) => (prop in alvo ? alvo[prop as keyof typeof alvo] : () => chain),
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

function derivarComViraRedigida() {
  vi.mocked(deriveMediaText).mockImplementation(async () => {
    redigida = true;
    return "transcrição do áudio real";
  });
}

describe("deriveMessageMedia — LGPD: não grava transcrição em mensagem já redigida (#1991)", () => {
  beforeEach(() => {
    redigida = false;
    filtrosDoUpdate = [];
    gravacoesEfetivas = [];
    downloadMock.mockReset().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
    updateEqMock.mockReset();
    messageRow.media_derived_status = null;
    messageRow.type = "audio";
    messageRow.media_storage_path = "org1/conv1/msg1.ogg";
    messageRow.media_mime = "audio/ogg";
    messageRow.body = null;
    bindingDeVisao = null;
    agenteComVideo = { id: "v1" };
    vi.mocked(deriveMediaText).mockReset().mockResolvedValue("transcrição do áudio real");
  });

  it("nota de voz sem legenda (body NULL) é transcrita — a guarda não pode recusá-la", async () => {
    messageRow.body = null;
    const r = await deriveMessageMedia(eventRow());
    expect(r.status, `detail=${r.detail}`).toBe("ok");
  });

  it("imagem com legenda é transcrita", async () => {
    messageRow.type = "image";
    messageRow.media_mime = "image/jpeg";
    messageRow.body = "olha isso";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status, `detail=${r.detail}`).toBe("ok");
  });

  it("lê → anonimiza → grava: a transcrição NÃO é gravada (nenhum UPDATE efetivo)", async () => {
    derivarComViraRedigida();

    const r = await deriveMessageMedia(eventRow());

    // A gravação não aconteceu: nada de "ok" sobre uma escrita recusada.
    expect(r.status).not.toBe("ok");
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("message_redacted");
  });

  it("lê → anonimiza → falha na última tentativa: o failed NÃO regrava o metadata que a cascata zerou", async () => {
    vi.mocked(deriveMediaText).mockImplementation(async () => {
      redigida = true;
      throw new Error("provedor fora do ar");
    });

    const r = await deriveMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(expect.objectContaining({ media_derived_status: "failed" }));
    expect(
      gravacoesEfetivas.filter((g) => "metadata" in g),
      "o failed regravou metadata numa mensagem anonimizada",
    ).toEqual([]);
  });

  it("controle: falha na última tentativa em mensagem viva grava failed com motivo", async () => {
    vi.mocked(deriveMediaText).mockRejectedValue(new Error("provedor fora do ar"));

    const r = await deriveMessageMedia(eventRow(4));

    expect(r.status).toBe("error");
    expect(gravacoesEfetivas).toContainEqual(
      expect.objectContaining({
        media_derived_status: "failed",
        metadata: expect.objectContaining({ media_derived_motivo: expect.stringMatching(/\S/) }),
      }),
    );
  });

  it("mensagem viva (não redigida) grava normal — controle do caminho feliz", async () => {
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_text: "transcrição do áudio real", media_derived_status: "ready" }),
    );
  });
});