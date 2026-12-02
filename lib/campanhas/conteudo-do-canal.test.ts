import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { moduloLigado } from "@/lib/instalacao/modulos";

import {
  camposDeGravacao,
  decidirConteudo,
  decidirVelocidade,
  fraseDaRecusa,
  lerModoDoCanal,
} from "./conteudo-do-canal";
import { LIMITE_DO_ASSUNTO_DO_EMAIL, LIMITE_DO_CORPO_DO_EMAIL } from "./conteudo-de-email";



vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: vi.fn(async () => true) }));

const WITHOUT_DATABASE = new Proxy({} as SupabaseClient, {
  get() {
    throw new Error("este caso não deveria ler o banco");
  },
});

const base = { organizationId: "org", channelSessionId: "canal", extras: [] as string[] };

describe("decidirConteudo", () => {
  it("QR number: free text with empty template columns", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, modoDoCanal: "text", pedido: { message_body: "Oi" } });
    expect(r).toEqual({
      ok: true,
      modo: "text",
      colunas: {
        message_mode: "text",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: null,
      },
    });
  });

  it("rejects free text on official numbers because the platform rejects it outside 24 hours", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, {
      ...base,
      modoDoCanal: "template",
      pedido: { message_mode: "text", message_body: "Oi" },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_modo_do_canal", status: 422 });
  });

  it("also rejects templates on QR numbers", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, modoDoCanal: "text", pedido: { message_mode: "template" } });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_modo_do_canal" });
  });

  it("official number with extras is rejected: each number has its own templates", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, extras: ["outro"], modoDoCanal: "template", pedido: {} });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_modelo_um_numero" });
  });

  it("official draft without a template still passes: preparation enforces content requirements", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, modoDoCanal: "template", pedido: {} });
    expect(r).toMatchObject({ ok: true, modo: "template", colunas: { message_mode: "template", provider_template_name: null } });
  });

  it("template without a language is rejected before database access", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, {
      ...base,
      modoDoCanal: "template",
      pedido: { provider_template_name: "oferta" },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_modelo_inexistente" });
  });

  it("non-campaign channel (social network)", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, modoDoCanal: null, pedido: {} });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_canal_indisponivel" });
  });
});

const CONNECTED_ACCOUNT = { from_email: "contato@empresa.test", api_key_last4: "abcd" };

function databaseOfAccountResend(response: "conectada" | "sem_conta" | "indisponivel"): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => {
      if (response === "indisponivel") return { data: null, error: { message: "leitura falhou" } };
      return { data: response === "conectada" ? CONNECTED_ACCOUNT : null, error: null };
    },
  };
  return new Proxy({} as SupabaseClient, {
    get(_target, prop) {
      if (prop === "from") {
        return (table: string) => {
          if (table !== "organization_resend_accounts") {
            throw new Error(`e-mail não deveria ler ${table}`);
          }
          return chain;
        };
      }
      if (prop === "then") return undefined;
      throw new Error(`leitura inesperada do banco: ${String(prop)}`);
    },
  });
}

const EMAIL = { email_subject: "Novidades de outubro", message_body: "Olá! Passando para contar." };

describe("decidirConteudo — EMAIL campaign (#3441)", () => {
  it("email channel comes from capability, not a request choice", async () => {
    await expect(lerModoDoCanal(WITHOUT_DATABASE, "org", null)).resolves.toEqual({
      existe: true,
      modo: "email",
      transmissao: false,
    });
  });

  it("(a) accepts subject and body: mode, columns and trimmed text", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const r = await decidirConteudo(databaseOfAccountResend("conectada"), {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: channel.existe ? channel.modo : null,
      pedido: { ...EMAIL, message_body: "  Olá! Passando para contar.  " },
    });
    expect(r).toEqual({
      ok: true,
      modo: "email",
      colunas: {
        message_mode: "email",
        provider_template_name: null,
        provider_template_language: null,
        provider_template_variables: {},
        email_subject: "Novidades de outubro",
      },
      conteudoDeEmail: { assunto: "Novidades de outubro", corpo: "Olá! Passando para contar." },
    });
  });

  it("(a) rejects empty subject, empty body and both size overflows with distinct reasons", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const decide = (request: Record<string, string | null>) =>
      decidirConteudo(databaseOfAccountResend("conectada"), {
        organizationId: "org",
        channelSessionId: null,
        extras: [],
        modoDoCanal: channel.existe ? channel.modo : null,
        pedido: request,
      });

    await expect(decide({ email_subject: "   ", message_body: "corpo" })).resolves.toMatchObject({
      ok: false,
      codigo: "campanha_email_assunto_vazio",
      status: 422,
    });
    await expect(decide({ email_subject: "assunto", message_body: "  " })).resolves.toMatchObject({
      ok: false,
      codigo: "campanha_email_corpo_vazio",
    });
    await expect(
      decide({ email_subject: "a".repeat(LIMITE_DO_ASSUNTO_DO_EMAIL + 1), message_body: "corpo" }),
    ).resolves.toMatchObject({ ok: false, codigo: "campanha_email_assunto_longo" });
    await expect(
      decide({ email_subject: "assunto", message_body: "b".repeat(LIMITE_DO_CORPO_DO_EMAIL + 1) }),
    ).resolves.toMatchObject({ ok: false, codigo: "campanha_email_corpo_longo" });
  });

  it("(d) organization WITHOUT a Resend account gets a reasoned rejection, never free text", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const r = await decidirConteudo(databaseOfAccountResend("sem_conta"), {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: channel.existe ? channel.modo : null,
      pedido: EMAIL,
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_email_sem_conta", status: 409 });
  });

  it("(d) UNREADABLE accounts are not treated as absent", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const r = await decidirConteudo(databaseOfAccountResend("indisponivel"), {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: channel.existe ? channel.modo : null,
      pedido: EMAIL,
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_email_conta_indisponivel", status: 503 });
  });

  it("(b) WhatsApp still rejects subjects without regression", async () => {
    const r = await decidirConteudo(WITHOUT_DATABASE, {
      ...base,
      modoDoCanal: "text",
      pedido: { message_body: "Oi", email_subject: "assunto de e-mail" },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_modo_do_canal", status: 422 });
  });

  it("(e) write receives new content: email mode, subject and trimmed body", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const decision = await decidirConteudo(databaseOfAccountResend("conectada"), {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: channel.existe ? channel.modo : null,
      pedido: { ...EMAIL, message_body: "  Olá! Passando para contar.  " },
    });
    if (!decision.ok) throw new Error("deveria ter passado");
    expect(camposDeGravacao(decision, "  Olá! Passando para contar.  ")).toEqual({
      message_body: "Olá! Passando para contar.",
      message_mode: "email",
      provider_template_name: null,
      provider_template_language: null,
      provider_template_variables: {},
      email_subject: "Novidades de outubro",
    });
  });

  it("email uses neither templates nor number rotation", async () => {
    const channel = await lerModoDoCanal(WITHOUT_DATABASE, "org", null);
    const modeOfChannel = channel.existe ? channel.modo : null;
    await expect(
      decidirConteudo(databaseOfAccountResend("conectada"), {
        organizationId: "org",
        channelSessionId: null,
        extras: ["outro-numero"],
        modoDoCanal: modeOfChannel,
        pedido: EMAIL,
      }),
    ).resolves.toMatchObject({ ok: false, codigo: "campanha_modo_do_canal" });
    await expect(
      decidirConteudo(databaseOfAccountResend("conectada"), {
        organizationId: "org",
        channelSessionId: null,
        extras: [],
        modoDoCanal: modeOfChannel,
        pedido: { ...EMAIL, provider_template_name: "oferta" },
      }),
    ).resolves.toMatchObject({ ok: false, codigo: "campanha_modo_do_canal" });
  });
});

describe("decidirConteudo — email campaigns follow the campanha_por_email module (doc 305)", () => {
  const emailRequest = (db: SupabaseClient) =>
    decidirConteudo(db, {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: "email",
      pedido: EMAIL,
    });

  it("disabled: create/edit rejected with a dedicated code before reading the sending account", async () => {
    vi.mocked(moduloLigado).mockClear();
    vi.mocked(moduloLigado).mockResolvedValueOnce(false);

    const r = await emailRequest(WITHOUT_DATABASE);
    expect(r).toMatchObject({ ok: false, codigo: "campanha_email_desligada", status: 404 });
    expect(vi.mocked(moduloLigado).mock.calls[0]![1]).toBe("campanha_por_email");
  });

  it("disabled: rejection precedes mode validation without describing email", async () => {
    vi.mocked(moduloLigado).mockResolvedValueOnce(false);
    const r = await decidirConteudo(WITHOUT_DATABASE, {
      organizationId: "org",
      channelSessionId: null,
      extras: [],
      modoDoCanal: "email",
      pedido: { message_mode: "text", message_body: "Oi" },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_email_desligada" });
  });

  it("enabled: email campaign accepted as in the rest of this file", async () => {
    vi.mocked(moduloLigado).mockResolvedValueOnce(true);
    const r = await emailRequest(databaseOfAccountResend("conectada"));
    expect(r).toMatchObject({ ok: true, modo: "email", colunas: { message_mode: "email" } });
  });

  it("WhatsApp campaigns do not query module state", async () => {
    vi.mocked(moduloLigado).mockClear();
    const r = await decidirConteudo(WITHOUT_DATABASE, { ...base, modoDoCanal: "text", pedido: { message_body: "Oi" } });
    expect(r).toMatchObject({ ok: true, modo: "text" });
    expect(moduloLigado).not.toHaveBeenCalled();
  });
});

describe("decidirVelocidade", () => {

  const official = { modo: "template" as const, transmissao: true, variaveis: {} };

  it("fast mode passes on official numbers; omitted choice preserves existing speed", () => {
    expect(decidirVelocidade({ ...official, pedida: "rapida", atual: "gradual" })).toEqual({ ok: true, velocidade: "rapida" });
    expect(decidirVelocidade({ ...official, pedida: undefined, atual: "rapida" })).toEqual({ ok: true, velocidade: "rapida" });
    expect(decidirVelocidade({ ...official, pedida: undefined, atual: "gradual" })).toEqual({ ok: true, velocidade: "gradual" });
  });

  it("fast or broadcast on QR numbers is rejected with code and message", () => {
    for (const requested of ["rapida", "transmissao"] as const) {
      const r = decidirVelocidade({ pedida: requested, atual: "gradual", modo: "text", transmissao: false, variaveis: {} });
      expect(r).toMatchObject({ ok: false, codigo: "campanha_velocidade_do_canal", status: 422 });
    }
  });

  it("fast/broadcast campaigns switching to QR numbers revert to gradual rather than failing the CHECK", () => {
    for (const current of ["rapida", "transmissao"] as const) {
      expect(
        decidirVelocidade({ pedida: undefined, atual: current, modo: "text", transmissao: false, variaveis: {} }),
      ).toEqual({ ok: true, velocidade: "gradual" });
    }
  });

  it("broadcast passes on capable numbers with no variables or only fixed text", () => {
    expect(decidirVelocidade({ ...official, pedida: "transmissao", atual: "gradual" })).toEqual({
      ok: true,
      velocidade: "transmissao",
    });
    expect(
      decidirVelocidade({
        ...official,
        pedida: "transmissao",
        atual: "gradual",
        variaveis: { "1": { kind: "fixed", value: "Cafeteira Elétrica" } },
      }),
    ).toEqual({ ok: true, velocidade: "transmissao" });
  });

  it("broadcast with per-person variables is rejected with a message naming the variable", () => {
    const r = decidirVelocidade({
      ...official,
      pedida: "transmissao",
      atual: "gradual",
      variaveis: { "1": { kind: "contact_first_name" }, "2": { kind: "fixed", value: "Cafeteira" } },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_transmissao_variavel", status: 422 });
    const sentence = r.ok ? "" : fraseDaRecusa(r, (x) => x);
    expect(sentence).toContain("({{1}})");
    expect(sentence).not.toContain("{{2}}");
    expect(sentence).not.toContain("{variaveis}");
  });

  it("changing a broadcast template to one containing a name is also rejected", () => {
    const r = decidirVelocidade({
      ...official,
      pedida: undefined,
      atual: "transmissao",
      variaveis: { "1": { kind: "contact_name" } },
    });
    expect(r).toMatchObject({ ok: false, codigo: "campanha_transmissao_variavel" });
  });

  it("broadcast on an incapable official provider is rejected; existing broadcast becomes fast", () => {
    const withoutBroadcast = { ...official, transmissao: false };
    expect(decidirVelocidade({ ...withoutBroadcast, pedida: "transmissao", atual: "gradual" })).toMatchObject({
      ok: false,
      codigo: "campanha_velocidade_do_canal",
    });
    expect(decidirVelocidade({ ...withoutBroadcast, pedida: undefined, atual: "transmissao" })).toEqual({
      ok: true,
      velocidade: "rapida",
    });
  });
});
