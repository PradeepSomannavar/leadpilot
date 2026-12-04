import { describe, expect, it } from "vitest";

import {
  lerAmbiente,
  nomeAindaEhPlaceholder,
  NOME_PLACEHOLDER_DA_INSTALACAO,
} from "@/lib/instalacao/ambiente";

describe("lerAmbiente", () => {
  it("finds each provider key that HAS a platform key", () => {
    const a = lerAmbiente({
      ANTHROPIC_API_KEY: "sk-ant-x",
      OPENAI_API_KEY: "sk-proj-x",
      OPENROUTER_API_KEY: "sk-or-x",
    });
    expect(a.chavesDeProvedor.anthropic).toBe(true);
    expect(a.chavesDeProvedor.openai).toBe(true);
    expect(a.chavesDeProvedor.openrouter).toBe(true);
  });

  it("Google never appears as configured through environment", () => {
    const a = lerAmbiente({ GOOGLE_API_KEY: "qualquer-coisa" });
    expect(a.chavesDeProvedor.google).toBe(false);
  });

  it("EMPTY variable is absent: the project .env contract", () => {


    const a = lerAmbiente({ ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "   " });
    expect(a.chavesDeProvedor.anthropic).toBe(false);
    expect(a.chavesDeProvedor.openrouter).toBe(false);
  });

  it("empty environment invents nothing", () => {
    const a = lerAmbiente({});
    expect(Object.values(a.chavesDeProvedor).some(Boolean)).toBe(false);
    expect(a.gateway).toBe(false);
    expect(a.email).toBe(false);
    expect(a.transporteDeWhatsapp).toEqual({ apontado: false, comChave: false });
  });

  it("configured email determines whether invitations actually send", () => {
    expect(lerAmbiente({}).email).toBe(false);
    expect(lerAmbiente({ RESEND_API_KEY: "re_x" }).email).toBe(true);


    expect(lerAmbiente({ SMTP_HOST: "smtp.revenda.com.br" }).email).toBe(true);
  });
});

describe("nomeAindaEhPlaceholder", () => {
  it("recognizes the organization named by the installer", () => {


    expect(nomeAindaEhPlaceholder({ slug: "minha-empresa", display_name: "Any" })).toBe(true);
    expect(nomeAindaEhPlaceholder({ slug: "outro", display_name: NOME_PLACEHOLDER_DA_INSTALACAO })).toBe(
      true,
    );
  });

  it("does not flag an already named business", () => {
    expect(nomeAindaEhPlaceholder({ slug: "clinica-vida", display_name: "Clínica Vida" })).toBe(
      false,
    );
    expect(nomeAindaEhPlaceholder({ slug: null, display_name: null })).toBe(false);
  });
});
