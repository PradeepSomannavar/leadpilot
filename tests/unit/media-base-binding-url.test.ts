import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeTranscricao from "@/lib/messaging/media/transcription";

const downloadMock = vi.fn();
const updateEqMock = vi.fn();
const inboxInsertMock = vi.fn();

const factoryMock = vi.fn(() => "modelo-de-mentira");
const transcribeDoSvcMock = vi.fn(async () => "transcrição de mentira");
const providerOfTranscriptionMock = vi.fn((cfgLocal: unknown) => ({
  transcribe: transcribeDoSvcMock,
}));

const dns = vi.hoisted(() => ({
  resposta: [] as Array<{ address: string; family: number }>,
  erro: null as Error | null,
}));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async () => {
    if (dns.erro) throw dns.erro;
    return dns.resposta;
  });

  return { lookup, default: { lookup } };
});

const BINDING_WITH_ENDPOINT = {
  provider: "openrouter",
  model_id: "acme/visao-1",
  credential_id: "cred-1",
  base_url: "https://gateway.interno.exemplo/v1",
};
const BINDING_WITHOUT_ENDPOINT = { ...BINDING_WITH_ENDPOINT, base_url: null };

let bindingOfTime: typeof BINDING_WITH_ENDPOINT | typeof BINDING_WITHOUT_ENDPOINT | null = BINDING_WITH_ENDPOINT;


let rowOfMessage = {
  id: "msg1",
  organization_id: "org1",
  type: "image" as string,
  media_mime: "image/jpeg",
  media_storage_path: "org1/conv1/msg1.jpg",
  media_derived_status: null as string | null,
};



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rowLocal =
        table === "ai_purpose_bindings"
          ? bindingOfTime
          : table === "agent_inbox_items"
            ? null
            : rowOfMessage;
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
          return { eq: () => ({ eq: async () => ({ error: null }) }) };
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: rowLocal ? [rowLocal] : [], error: null }).then(resolve),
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
  deriveMediaText: vi.fn(async () => "derivado de mentira"),

}));

const credential = vi.hoisted(() => ({
  origemDaChave: "credencial_da_organizacao" as "credencial_da_organizacao" | "chave_da_instalacao",
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openrouter",
    apiKey: "chave-do-binding",
    origemDaChave: credential.origemDaChave,
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
  })),
}));


vi.mock("@/lib/agent-engine/edge/llm/providers", () => ({
  createDefaultRegistry: () => ({
    openrouter: factoryMock,
    openai: factoryMock,
    anthropic: factoryMock,
    google: factoryMock,
  }),


  OPENROUTER_ENDPOINT: "https://openrouter.ai/api/v1",
  openRouterAttributionHeaders: () => undefined,
}));

vi.mock("@/lib/ai/points/capability-in-effective", () => ({
  effectiveVision: vi.fn(async () => ({ enxerga: true, sabemos: true })),
}));


vi.mock("ai", () => ({
  generateText: vi.fn(async () => ({ text: "descrição de mentira" })),
}));

vi.mock("@/lib/messaging/media/transcription", async (importOriginal) => ({


  ...(await importOriginal<typeof ModuloDeTranscricao>()),


  apiTranscriptionProvider: (cfg: unknown) => providerOfTranscriptionMock(cfg),
}));

const transcriptionDoEnv = vi.hoisted(() => ({ apiKey: "", baseUrl: "", model: "", languages: "" }));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<{ env: Env }>();
  return {
    env: {
      ...real.env,
      get TRANSCRIPTION_API_KEY() {
        return transcriptionDoEnv.apiKey;
      },
      get TRANSCRIPTION_BASE_URL() {
        return transcriptionDoEnv.baseUrl;
      },
      get TRANSCRIPTION_MODEL() {
        return transcriptionDoEnv.model;
      },
      get TRANSCRIPTION_LANGUAGES() {
        return transcriptionDoEnv.languages;
      },
      get IA_DESTINOS_INTERNOS_PERMITIDOS() {
        return destinationsInternosDoEnv.valor;
      },
    },
  };
});

function withTranscriptionInEnv(t: Partial<typeof transcriptionDoEnv> = {}): void {
  Object.assign(transcriptionDoEnv, { apiKey: "", baseUrl: "", model: "", languages: "" }, t);
}

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { forgetInternalDestinations } from "@/lib/automation/internal-destinations-authorized";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import type { Env } from "@/lib/env";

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


function depsOfCall(): DeriveDeps {
  const call = vi.mocked(deriveMediaText).mock.calls[0];
  if (!call) throw new Error("deriveMediaText não foi chamado: a derivação parou antes das deps");
  const deps = call[3];
  if (!deps) throw new Error("deriveMediaText foi chamado sem deps");
  return deps;
}


const destinationsInternosDoEnv = vi.hoisted(() => ({ valor: "" }));

function withDestinationsAuthorized(value = ""): void {
  destinationsInternosDoEnv.valor = value;
}


function corposOfCentral(): string[] {
  return inboxInsertMock.mock.calls.map((c) =>
    String((c[0] as { body?: string } | undefined)?.body ?? ""),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  withTranscriptionInEnv();
  withDestinationsAuthorized();
  forgetInternalDestinations();
  dns.erro = null;
  dns.resposta = [{ address: "93.184.216.34", family: 4 }];
  credential.origemDaChave = "credencial_da_organizacao";
  bindingOfTime = BINDING_WITH_ENDPOINT;
  rowOfMessage = {
    id: "msg1",
    organization_id: "org1",
    type: "image",
    media_mime: "image/jpeg",
    media_storage_path: "org1/conv1/msg1.jpg",
    media_derived_status: null,
  };
  downloadMock.mockResolvedValue({ data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("media worker: view binding base_url (#855)", () => {
  it("passes the base_url of the binding to the provider factory", async () => {
    await deriveMessageMedia(eventRow());

    expect(vi.mocked(deriveMediaText)).toHaveBeenCalledWith(
      "image",
      expect.any(Buffer),
      "image/jpeg",
      expect.any(Object),
    );

    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).toHaveBeenCalledWith(
      "chave-do-binding",
      "acme/visao-1",
      "https://gateway.interno.exemplo/v1",
    );
  });

  it("without base_url in the binding, the factory has the provider's default endpoint", async () => {
    bindingOfTime = BINDING_WITHOUT_ENDPOINT;

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).toHaveBeenCalledWith("chave-do-binding", "acme/visao-1", undefined);
  });

  it("uses the .env transcription service when it is configured", async () => {
    withTranscriptionInEnv({
      apiKey: "chave-do-servico",
      baseUrl: "https://api.groq.com/openai/v1",
      model: "whisper-large-v3",
    });
    rowOfMessage = {
      ...rowOfMessage,
      type: "audio",
      media_mime: "audio/ogg",
      media_storage_path: "org1/conv1/msg1.ogg",
    };

    await deriveMessageMedia(eventRow());

    expect(providerOfTranscriptionMock).toHaveBeenCalledWith({
      apiKey: "chave-do-servico",
      baseUrl: "https://api.groq.com/openai/v1",
      model: "whisper-large-v3",
      languages: [],
    });
  });

  it("without own service, .env template and language go to transcription with organization key", async () => {
    withTranscriptionInEnv({ model: "gpt-transcribe", languages: "es" });
    rowOfMessage = {
      ...rowOfMessage,
      type: "audio",
      media_mime: "audio/ogg",
      media_storage_path: "org1/conv1/msg1.ogg",
    };

    await deriveMessageMedia(eventRow());

    expect(providerOfTranscriptionMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-transcribe", languages: ["es"] }),
    );
    expect(providerOfTranscriptionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: expect.anything() }),
    );
  });

  it("model and BASE_URL of another service without its own key: follow whisper-1 on OpenAI", async () => {
    withTranscriptionInEnv({ model: "whisper-large-v3", baseUrl: "https://api.groq.com/openai/v1" });
    rowOfMessage = {
      ...rowOfMessage,
      type: "audio",
      media_mime: "audio/ogg",
      media_storage_path: "org1/conv1/msg1.ogg",
    };

    await deriveMessageMedia(eventRow());

    expect(providerOfTranscriptionMock).toHaveBeenCalledWith(expect.objectContaining({ model: "whisper-1" }));
    expect(providerOfTranscriptionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: expect.anything() }),
    );
  });

  it("without anything in the .env, the transcription continues with whisper-1 and no language — the usual behavior", async () => {
    withTranscriptionInEnv();
    rowOfMessage = {
      ...rowOfMessage,
      type: "audio",
      media_mime: "audio/ogg",
      media_storage_path: "org1/conv1/msg1.ogg",
    };

    await deriveMessageMedia(eventRow());

    expect(providerOfTranscriptionMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: "whisper-1", languages: [] }),
    );
  });

  it("refuses metadata address in the view binding and does not send the key", async () => {
    bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "http://169.254.169.254/v1" };

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).not.toHaveBeenCalled();
    expect(text).toBeTruthy();
    const corpos = inboxInsertMock.mock.calls.map((c) =>
      String((c[0] as { body?: string } | undefined)?.body ?? ""),
    );
    expect(corpos.some((b) => b.includes("unsafe_url:private_host"))).toBe(true);
  });

  it("with organization address and INSTALLATION key, refusal before key leaves", async () => {
    credential.origemDaChave = "chave_da_instalacao";
    bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "https://gateway.publico.exemplo/v1" };
    dns.resposta = [{ address: "93.184.216.34", family: 4 }];

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");



    expect(factoryMock).not.toHaveBeenCalled();
    expect(text).toBeTruthy();
    const corpos = inboxInsertMock.mock.calls.map((c) =>
      String((c[0] as { body?: string } | undefined)?.body ?? ""),
    );
    expect(corpos.some((b) => b.includes("add the company's key in AI Agent and Providers"))).toBe(true);
  });

  it("with the organization's address and DELA credentials, continue sending", async () => {
    credential.origemDaChave = "credencial_da_organizacao";
    bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "https://gateway.publico.exemplo/v1" };
    dns.resposta = [{ address: "93.184.216.34", family: 4 }];

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).toHaveBeenCalledWith(
      "chave-do-binding",
      "acme/visao-1",
      "https://gateway.publico.exemplo/v1",
    );
  });

  it("refuses public appearance name that resolves to internal IP", async () => {
    bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "https://coletor.exemplo/v1" };
    dns.resposta = [{ address: "10.1.2.3", family: 4 }];

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(factoryMock).not.toHaveBeenCalled();
    expect(text).toBeTruthy();
    const corpos = inboxInsertMock.mock.calls.map((c) =>
      String((c[0] as { body?: string } | undefined)?.body ?? ""),
    );
    expect(corpos.some((b) => b.includes("unsafe_url:private_ip"))).toBe(true);
  });

  it("does not send the transcription service key to an internal address", async () => {
    withTranscriptionInEnv({
      apiKey: "chave-do-servico",
      baseUrl: "http://169.254.169.254/v1",
    });

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(transcribeDoSvcMock).not.toHaveBeenCalled();
    expect(text).not.toContain("transcrição de mentira");
    const corpos = inboxInsertMock.mock.calls.map((c) =>
      String((c[0] as { body?: string } | undefined)?.body ?? ""),
    );
    expect(corpos.some((b) => b.includes("unsafe_url:private_host"))).toBe(true);
  });

  it("continues transcribing in the service when the address is accepted", async () => {
    withTranscriptionInEnv({
      apiKey: "chave-do-servico",
      baseUrl: "https://api.groq.com/openai/v1",
    });

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(transcribeDoSvcMock).toHaveBeenCalledTimes(1);
    expect(text).toBe("transcrição de mentira");
  });

  it("the key only in the environment no longer turns on the service: the ruler is `env` (#964)", async () => {
    vi.stubEnv("TRANSCRIPTION_API_KEY", "chave-só-no-ambiente");
    vi.stubEnv("TRANSCRIPTION_BASE_URL", "https://api.groq.com/openai/v1");
    vi.stubEnv("TRANSCRIPTION_MODEL", "whisper-large-v3");
    withTranscriptionInEnv();
    rowOfMessage = {
      ...rowOfMessage,
      type: "audio",
      media_mime: "audio/ogg",
      media_storage_path: "org1/conv1/msg1.ogg",
    };

    await deriveMessageMedia(eventRow());

    expect(providerOfTranscriptionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "chave-só-no-ambiente" }),
    );
    expect(providerOfTranscriptionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://api.groq.com/openai/v1" }),
    );
  });
  describe("#1004: internal destinations authorized by INSTALLATION", () => {
    it("1. inmate that no one listed is refused, and the notice says WHERE it is released", async () => {
      withDestinationsAuthorized();
      withTranscriptionInEnv({ apiKey: "chave-do-servico", baseUrl: "http://10.1.2.7:8080/v1" });

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

      expect(transcribeDoSvcMock, "a chave saiu para um endereço interno").not.toHaveBeenCalled();
      expect(text).not.toContain("transcrição de mentira");
      const corpos = corposOfCentral();
      expect(corpos.some((b) => b.includes("unsafe_url:private_host"))).toBe(true);
      expect(corpos.some((b) => b.includes("Internal destinations"))).toBe(true);
    });

    it("2. internal listed, and configured by INSTALLATION, passes", async () => {
      withDestinationsAuthorized("10.1.0.0/16");
      withTranscriptionInEnv({ apiKey: "chave-do-servico", baseUrl: "http://10.1.2.7:8080/v1" });

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

      expect(transcribeDoSvcMock).toHaveBeenCalledTimes(1);
      expect(text).toBe("transcrição de mentira");
    });

    it("3. the SAME listed address chosen by an ORGANIZATION is refused", async () => {
      withDestinationsAuthorized("10.1.0.0/16");
      vi.stubEnv("OPENROUTER_API_KEY", "");
      bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "http://10.1.2.7:8080/v1" };

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

      expect(factoryMock, "a lista da instalação autorizou o endereço da empresa").not.toHaveBeenCalled();
      expect(text).toBeTruthy();
      const corpos = corposOfCentral();
      expect(corpos.some((b) => b.includes("unsafe_url:private_host"))).toBe(true);


      expect(corpos.some((b) => b.includes("an address chosen by the company can't point to the server's internal network"))).toBe(true);
    });

    it("4. listed, but with a protocol that the guards refuse, remains refused", async () => {
      withDestinationsAuthorized("0.0.0.0/0");
      withTranscriptionInEnv({ apiKey: "chave-do-servico", baseUrl: "http://[::1]:8080/v1" });

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

      expect(transcribeDoSvcMock).not.toHaveBeenCalled();
      expect(text).not.toContain("transcrição de mentira");
      expect(corposOfCentral().some((b) => b.includes("unsafe_url:ipv6_literal"))).toBe(true);
    });

    it("5. name that resolves to an address OUTSIDE the list is rejected", async () => {
      withDestinationsAuthorized("10.1.0.0/16");
      withTranscriptionInEnv({
        apiKey: "chave-do-servico",
        baseUrl: "https://coletor.interno.exemplo/v1",
      });
      dns.resposta = [{ address: "10.9.9.9", family: 4 }];

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

      expect(transcribeDoSvcMock, "decidiu pelo nome, sem olhar o endereço").not.toHaveBeenCalled();
      expect(text).not.toContain("transcrição de mentira");
      expect(corposOfCentral().some((b) => b.includes("unsafe_url:private_ip"))).toBe(true);
    });

    it("6. listed intern, with the INSTALLATION key in an organization, continues to refuse", async () => {
      withDestinationsAuthorized("10.1.0.0/16");
      credential.origemDaChave = "chave_da_instalacao";
      bindingOfTime = { ...BINDING_WITH_ENDPOINT, base_url: "http://10.1.2.7:8080/v1" };

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

      expect(factoryMock).not.toHaveBeenCalled();
      expect(text).toBeTruthy();
      expect(corposOfCentral().some((b) => b.includes("add the company's key in AI Agent and Providers"))).toBe(true);
    });

    it("CONTROL: the list does not swallow the path that already worked", async () => {


      withDestinationsAuthorized("10.1.0.0/16");
      withTranscriptionInEnv({ apiKey: "chave-do-servico", baseUrl: "https://api.groq.com/openai/v1" });

      await deriveMessageMedia(eventRow());
      const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

      expect(transcribeDoSvcMock).toHaveBeenCalledTimes(1);
      expect(text).toBe("transcrição de mentira");
    });
  });
});
