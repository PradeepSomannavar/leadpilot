import { describe, expect, it } from "vitest";

import {
  readEnvironment,
  isNameStillPlaceholder,
  INSTALLATION_NAME_PLACEHOLDER,
} from "@/lib/installation/environment";

describe("lerAmbiente", () => {
  it("finds each provider key that HAS a platform key", () => {
    const a = readEnvironment({
      ANTHROPIC_API_KEY: "sk-ant-x",
      OPENAI_API_KEY: "sk-proj-x",
      OPENROUTER_API_KEY: "sk-or-x",
    });
    expect(a.chavesDeProvedor.anthropic).toBe(true);
    expect(a.chavesDeProvedor.openai).toBe(true);
    expect(a.chavesDeProvedor.openrouter).toBe(true);
  });

  it("Google never appears as configured through environment", () => {
    const a = readEnvironment({ GOOGLE_API_KEY: "qualquer-coisa" });
    expect(a.chavesDeProvedor.google).toBe(false);
  });

  it("EMPTY variable is absent: the project .env contract", () => {


    const a = readEnvironment({ ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "   " });
    expect(a.chavesDeProvedor.anthropic).toBe(false);
    expect(a.chavesDeProvedor.openrouter).toBe(false);
  });

  it("empty environment invents nothing", () => {
    const a = readEnvironment({});
    expect(Object.values(a.chavesDeProvedor).some(Boolean)).toBe(false);
    expect(a.gateway).toBe(false);
    expect(a.email).toBe(false);
    expect(a.transporteDeWhatsapp).toEqual({ apontado: false, comChave: false });
  });

  it("configured email determines whether invitations actually send", () => {
    expect(readEnvironment({}).email).toBe(false);
    expect(readEnvironment({ RESEND_API_KEY: "re_x" }).email).toBe(true);


    expect(readEnvironment({ SMTP_HOST: "smtp.revenda.com.br" }).email).toBe(true);
  });
});

describe("nomeAindaEhPlaceholder", () => {
  it("recognizes the organization named by the installer", () => {


    expect(isNameStillPlaceholder({ slug: "minha-empresa", display_name: "Any" })).toBe(true);
    expect(isNameStillPlaceholder({ slug: "outro", display_name: INSTALLATION_NAME_PLACEHOLDER })).toBe(
      true,
    );
  });

  it("does not flag an already named business", () => {
    expect(isNameStillPlaceholder({ slug: "clinica-vida", display_name: "Clínica Vida" })).toBe(
      false,
    );
    expect(isNameStillPlaceholder({ slug: null, display_name: null })).toBe(false);
  });
});
