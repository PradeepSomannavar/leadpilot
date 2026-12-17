import { describe, expect, it } from "vitest";

import {
  applySignature,
  capitalizeInitials,
  signatureConfig,
  signatureLine,
} from "./subscription";

describe("configAssinatura", () => {
  it("degenera para tudo desligado quando não há settings (adição não muda instalação existente)", () => {
    expect(signatureConfig(undefined)).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false });
    expect(signatureConfig({})).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false });
    expect(signatureConfig({ outras: 1 })).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false });
  });

  it("lê humanos/ia/nome_ia do settings, e jsonb torto degrada sem lançar", () => {
    const on = signatureConfig({
      assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Ana I.A." },
    });
    expect(on).toEqual({ humanos: true, ia: true, nomeIa: "Ana I.A.", porAgente: false });

    // A string "true" não liga — só o booleano (régua da casa).
    expect(signatureConfig({ assinatura_mensagens: { humanos: "true", ia: 1 } }).humanos).toBe(false);
    expect(signatureConfig({ assinatura_mensagens: "lixo" })).toEqual({
      humanos: false,
      ia: false,
      nomeIa: "Assistente Virtual",
      porAgente: false,
    });
  });
});

describe("capitalizarIniciais", () => {
  it("põe a primeira letra de cada palavra em maiúscula, sem rebaixar 'da/de/do'", () => {
    expect(capitalizeInitials("junior da silva")).toBe("Junior Da Silva");
    expect(capitalizeInitials("carlos gaban")).toBe("Carlos Gaban");
    expect(capitalizeInitials("")).toBe("");
  });
});

describe("linhaDeAssinatura", () => {
  it("humano: `*Nome*\n` com iniciais em maiúsculo, quando a config liga humanos", () => {
    expect(signatureLine({ humanos: true, ia: false, nomeIa: "x", porAgente: false }, "user", "carlos gaban")).toBe(
      "*Carlos Gaban*\n",
    );
  });

  it("humano desligado → null, mesmo com o nome à mão", () => {
    expect(signatureLine({ humanos: false, ia: false, nomeIa: "x", porAgente: false }, "user", "Carlos")).toBeNull();
  });

  it("humano sem nome resolvido → null (não assina uma linha sem dono)", () => {
    expect(signatureLine({ humanos: true, ia: false, nomeIa: "x", porAgente: false }, "user", "  ")).toBeNull();
    expect(signatureLine({ humanos: true, ia: false, nomeIa: "x", porAgente: false }, "user", null)).toBeNull();
  });

  it("IA: usa o nome configurável da organização, no formato que ela deu", () => {
    expect(signatureLine({ humanos: false, ia: true, nomeIa: "Assistente Virtual", porAgente: false }, "ai")).toBe(
      "*Assistente Virtual*\n",
    );
    expect(signatureLine({ humanos: false, ia: true, nomeIa: "Agente Juliana", porAgente: false }, "ai")).toBe(
      "*Agente Juliana*\n",
    );
  });

  it("IA desligada → null", () => {
    expect(signatureLine({ humanos: false, ia: false, nomeIa: "x", porAgente: false }, "ai")).toBeNull();
  });
});

describe("aplicarAssinatura", () => {
  it("prefixa o texto quando há assinatura", () => {
    expect(applySignature("*Carlos*\n", "Bom dia!")).toBe("*Carlos*\nBom dia!");
  });

  it("devolve o texto como veio sem assinatura ou sem texto — mídia sem legenda não ganha linha solta", () => {
    expect(applySignature(null, "oi")).toBe("oi");
    expect(applySignature("*Carlos*\n", null)).toBeNull();
    expect(applySignature("*Carlos*\n", "")).toBe("");
  });
});
describe("semAssinatura — a volta do que aplicarAssinatura pôs (#2079)", async () => {
  const { withoutSignature: withoutSignature } = await import("./subscription");

  it("tira exatamente a linha que a assinatura pôs, para IA e humano", () => {
    const cfg = signatureConfig({ assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Bia" } });
    for (const row of [signatureLine(cfg, "ai"), signatureLine(cfg, "user", "carlos gaban")]) {
      expect(withoutSignature(applySignature(row, "oi\n*tudo bem?*") ?? "")).toBe("oi\n*tudo bem?*");
    }
  });

  it("texto sem assinatura volta como veio, inclusive negrito que não é a primeira linha", () => {
    expect(withoutSignature("oi")).toBe("oi");
    expect(withoutSignature("*promo*")).toBe("*promo*");
  });
});
