import { describe, expect, it } from "vitest";

import {
  lerAmbiente,
  nomeAindaEhPlaceholder,
  NOME_PLACEHOLDER_DA_INSTALACAO,
} from "@/lib/instalacao/ambiente";

describe("lerAmbiente", () => {
  it("enxerga a chave de cada provedor que TEM chave de plataforma", () => {
    const a = lerAmbiente({
      ANTHROPIC_API_KEY: "sk-ant-x",
      OPENAI_API_KEY: "sk-proj-x",
      OPENROUTER_API_KEY: "sk-or-x",
    });
    expect(a.chavesDeProvedor.anthropic).toBe(true);
    expect(a.chavesDeProvedor.openai).toBe(true);
    expect(a.chavesDeProvedor.openrouter).toBe(true);
  });

  it("o Google nunca aparece como configurado por ambiente", () => {
    const a = lerAmbiente({ GOOGLE_API_KEY: "qualquer-coisa" });
    expect(a.chavesDeProvedor.google).toBe(false);
  });

  it("variável VAZIA é ausente — é o contrato do .env do projeto", () => {
    // O template gera `CHAVE=` e o README promete "deixe vazio e cadastre
    // depois". Tratar isso como configurado inverteria a promessa.
    const a = lerAmbiente({ ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "   " });
    expect(a.chavesDeProvedor.anthropic).toBe(false);
    expect(a.chavesDeProvedor.openrouter).toBe(false);
  });

  it("ambiente vazio não inventa nada", () => {
    const a = lerAmbiente({});
    expect(Object.values(a.chavesDeProvedor).some(Boolean)).toBe(false);
    expect(a.gateway).toBe(false);
    expect(a.email).toBe(false);
    expect(a.transporteDeWhatsapp).toEqual({ apontado: false, comChave: false });
  });

  it("e-mail configurado é o que decide se o convite sai de verdade", () => {
    expect(lerAmbiente({}).email).toBe(false);
    expect(lerAmbiente({ RESEND_API_KEY: "re_x" }).email).toBe(true);
    // O outro transporte conta igual: quem preencheu só o SMTP tem e-mail, e
    // ler apenas a chave do serviço externo o chamaria de não configurado.
    expect(lerAmbiente({ SMTP_HOST: "smtp.revenda.com.br" }).email).toBe(true);
  });
});

describe("nomeAindaEhPlaceholder", () => {
  it("reconhece a organização que o instalador batizou", () => {
    // O `install.sh` nunca pergunta o nome do negócio: toda instalação nasce
    // "Minha Empresa", e esse texto aparece no cabeçalho do wizard.
    expect(nomeAindaEhPlaceholder({ slug: "minha-empresa", display_name: "Any" })).toBe(true);
    expect(nomeAindaEhPlaceholder({ slug: "outro", display_name: NOME_PLACEHOLDER_DA_INSTALACAO })).toBe(
      true,
    );
  });

  it("não acusa quem já deu um nome ao negócio", () => {
    expect(nomeAindaEhPlaceholder({ slug: "clinica-vida", display_name: "Clínica Vida" })).toBe(
      false,
    );
    expect(nomeAindaEhPlaceholder({ slug: null, display_name: null })).toBe(false);
  });
});
