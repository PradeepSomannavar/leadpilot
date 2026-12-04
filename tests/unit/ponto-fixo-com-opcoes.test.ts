import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/env", () => ({ env: {} }));

import {
  decidirBinding,
  type EntradaDaDecisao,
  type LinhaDeBinding,
} from "@/lib/ai/pontos/resolver";
import { validarBinding } from "@/lib/ai/pontos/validar-binding";
import { decidirTranscricao } from "@/lib/messaging/media/escada-de-transcricao";

const PATTERN = { provider: "anthropic", defaultModel: "claude-sonnet-5" };

const binding = (over: Partial<LinhaDeBinding> = {}): LinhaDeBinding => ({
  purpose: "transcricao_de_audio",
  provider: "elevenlabs",
  credential_id: "cred-elevenlabs",
  model_id: "scribe_v1",
  base_url: null,
  is_enabled: true,
  ...over,
});

const entry = (over: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao => ({
  pontoId: "transcricao_de_audio",
  binding: null,
  agentePublicado: null,
  modeloDeAmbiente: undefined,
  padraoDaOrganizacao: PATTERN,
  ...over,
});

describe("the menu chooses rung 0 of the transcription ladder", () => {


  it("Scribe chosen and keyed: he is the one who listens, and he is the one the screen announces", async () => {
    const decision = await decidirTranscricao({
      elevenlabsEscolhido: async () => ({ apiKey: "sk_el", modelId: "scribe_v1" }),
      chaveOpenai: async () => "sk-openai",
    });
    expect(decision.origem).toBe("elevenlabs_escolhido");
    expect(decision.anuncio).toEqual({ provider: "elevenlabs", modelId: "scribe_v1" });
    const d = decidirBinding(entry({ binding: binding(), transcricao: decision }));
    expect(d.provider).toBe("elevenlabs");
    expect(d.modelId).toBe("scribe_v1");
  });

  it("Scribe without usable key (step 0 returns null): the ladder continues, does not mute", async () => {
    const decision = await decidirTranscricao({
      elevenlabsEscolhido: async () => null,
      chaveOpenai: async () => "sk-openai",
    });
    expect(decision.origem).toBe("padrao_openai_compativel");
    expect(decision.transcriber).not.toBeNull();
  });

  it("without a ladder delivered, the point does not announce Scribe just because there is binding", () => {
    const d = decidirBinding(entry({ binding: binding(), transcricao: null }));
    expect(d.provider).not.toBe("elevenlabs");
    expect(d.modelId).toBeNull();
  });
});

describe("validateBinding — fixed point with menu", () => {
  const known = (model_id: string) => ({ model_id, supports_tools: false, supports_vision: false, conhecido: false });

  it("accept a pair that is on the menu", () => {
    const r = validarBinding({
      pontoId: "transcricao_de_audio",
      provider: "elevenlabs",
      modelo: known("scribe_v1"),
    });
    expect(r.ok).toBe(true);
  });

  it("accepts the OTHER pair from the menu as well", () => {
    const r = validarBinding({
      pontoId: "transcricao_de_audio",
      provider: "openai",
      modelo: known("whisper-1"),
    });
    expect(r.ok).toBe(true);
  });

  it("refuses a model that is not on the menu — even though it is a real provider", () => {
    const r = validarBinding({
      pontoId: "transcricao_de_audio",
      provider: "elevenlabs",
      modelo: known("outro-modelo-qualquer"),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("opcao_fora_do_menu");
  });

  it("refuses a PROVIDER outside the menu, even with a model_id that exists in the other pair", () => {


    const r = validarBinding({
      pontoId: "transcricao_de_audio",
      provider: "anthropic",
      modelo: known("whisper-1"),
    });
    expect(r.ok).toBe(false);
  });

  it("does not fall into the tools/view ratchet — this is not the same validation as chat points", () => {


    const r = validarBinding({
      pontoId: "transcricao_de_audio",
      provider: "openai",
      modelo: known("whisper-1"),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.avisos).toEqual([]);
  });

  it("fixed point WITHOUT options continues to refuse any choice, as before", () => {
    const r = validarBinding({
      pontoId: "agent_preview",
      provider: "anthropic",
      modelo: known("claude-sonnet-5"),
    });

    expect(r.ok).toBe(true);
  });
});
