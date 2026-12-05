import { describe, expect, it } from "vitest";

import { normalizeVoiceId, voiceIdIssue } from "./voice-id";

describe("problemaNoVoiceId", () => {
  it("aceita ids da ElevenLabs e ids próprios do cliente, inclusive fora do catálogo", () => {
    expect(voiceIdIssue("21m00Tcm4TlvDq8ikWAM")).toBeNull();
    expect(voiceIdIssue("vozPropriaDoCliente123")).toBeNull();
    expect(voiceIdIssue("voz-com_hifen-123")).toBeNull();
    expect(voiceIdIssue("  EXAVITQu4vr4xnSDxMaL  ")).toBeNull();
  });

  it("recusa vazio, curto demais e texto que não é um id", () => {
    expect(voiceIdIssue("")).toBe("vazio");
    expect(voiceIdIssue("   ")).toBe("vazio");
    expect(voiceIdIssue("abc123")).toBe("formato");
    expect(voiceIdIssue("minha voz")).toBe("formato");
    expect(voiceIdIssue("1234/5678")).toBe("formato");
  });

  it("normaliza só o espaço das pontas — nunca 'corrige' o id", () => {
    expect(normalizeVoiceId("  vozPropriaDoCliente123 ")).toBe("vozPropriaDoCliente123");
  });
});
