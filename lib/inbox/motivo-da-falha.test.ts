import { describe, expect, it } from "vitest";
import { motivoDaFalhaDaMensagem } from "./motivo-da-falha";

const t = (s: string) => s;
const motivo = (error_code: string | null, error_message: string | null) =>
  motivoDaFalhaDaMensagem({ error_code, error_message }, t);
const GENERICA = "This message couldn't be sent.";

describe("motivoDaFalhaDaMensagem: a frase nossa aparece", () => {
  it.each([
    ["pre_go_live", "Automatic sending blocked by the channel's test mode."],
    ["pre_go_live_indisponivel", "We couldn't check the AI's access. No message was sent."],
    ["org_suspensa", "Automatic sending blocked: the organization is suspended."],
  ])("%s mostra a frase que o envio grava", (codigo, texto) => {
    expect(motivo(codigo, texto)).toBe(texto);
  });

  it("canal excluído: a frase do envio, sem falar de automação", () => {
    const m = motivo("channel_archived", "This number was removed from the Connections Center.");
    expect(m).toBe("This number was removed from the Connections Center.");
    expect(m).not.toMatch(/automation/);
  });

  it("título de um código que nenhum mapa conhece é a única pista: aparece", () => {
    expect(motivo("131999", "Some new platform failure title."))
      .toBe("Some new platform failure title.");
  });
});

// O envio de modelo grava o código GENÉRICO do adapter e põe a causa no texto.
// A frase genérica do canal ("confira a conexão") mentiria: em 21/09 um modelo
// com cabeçalho de imagem virou `template_missing_values: 1` (JanelaFechadaAviso).
describe("motivoDaFalhaDaMensagem: a recusa do modelo diz a causa", () => {
  it.each([
    ["template_missing_values: 1", "A template variable's value is missing for this contact."],
    ["canal_x_template_failed: 400 bad [plataforma:132000]", "The values sent don't match the template's variables."],
  ])("código genérico do adapter + %s", (texto, frase) => {
    expect(motivo("canal_x_error", texto)).toBe(frase);
  });

  it("código numérico da plataforma com frase própria: a frase em português, não o título", () => {
    expect(motivo("131049", "This message was not delivered to maintain healthy ecosystem engagement."))
      .toMatch(/^WhatsApp limited how many promotions this person receives\./);
  });
});

// O envio de modelo (`send-template-for-session.ts`) grava `<canal>_<código>: <texto
// do provedor>` debaixo do código genérico do adapter. Na v3 isso caía na frase do
// canal — "Confira a conexão em Conexões" —, uma instrução falsa para modelo recusado.
describe("motivoDaFalhaDaMensagem: o prefixo do envio de modelo", () => {
  const CONEXAO = /Confira a conexão/;

  it("código da plataforma com frase nossa: a frase (132000)", () => {
    const m = motivo("meta_error", "meta_132000: (#132000) Number of parameters does not match the expected number of params");
    expect(m).toBe("The values sent don't match the template's variables.");
  });

  it("código sem frase nossa: o texto do provedor, com o código à vista (100, o #2659)", () => {
    const m = motivo("meta_error", "meta_100: Parameter name is missing or empty");
    expect(m).toBe("(#100) Parameter name is missing or empty");
    expect(m).not.toMatch(CONEXAO);
  });

  it("o código já no texto do provedor não sai repetido", () => {
    expect(motivo("meta_error", "meta_131009: (#131009) Parameter value is not valid"))
      .toBe("(#131009) Parameter value is not valid");
  });

  it.each([
    ["template_missing: promo (pt_BR) isn't in the mirror", /^This template isn't in the number's template list\./],
    ["template_stale: promo changed at Meta since it was configured", /^The template changed on the platform after it was configured\./],
  ])("conferência contra o espelho: %s tem frase própria", (texto, frase) => {
    const m = motivo("meta_error", texto);
    expect(m).toMatch(frase);
    expect(m).not.toMatch(CONEXAO);
  });

  // `erro` só nasce do `buildComponents` (defeito nosso, nada saiu): frase própria,
  // sem o texto interno do montador.
  it.each([
    "meta_erro: buildComponents: slot body espera 'currency', que este montador ainda não sabe montar",
    "meta_erro: build_failed",
  ])("recusa sem código (%s): frase própria, sem o texto interno", (texto) => {
    const m = motivo("meta_error", texto);
    expect(m).toBe("We couldn't build the template values for this send. Nothing was sent.");
    expect(m).not.toMatch(/buildComponents|build_failed|Confira a conexão/);
  });

  // Acesso quebrado: aqui a conexão está de fato com problema, e a frase manda
  // para Conexões em vez de mostrar o texto do provedor em inglês.
  it.each([
    ["meta_190: Error validating access token: Session has expired", /^Access to the Official WhatsApp expired or was revoked\. Reconnect the number in Connections\.$/],
    ["meta_10: Application does not have permission for this action", /^Permission for this send is missing on the Official WhatsApp\. Review the number's permissions in Connections\.$/],
    ["meta_200: Permissions error", /^Permission for this send is missing on the Official WhatsApp\. Review the number's permissions in Connections\.$/],
  ])("acesso: %s manda reconectar/rever permissões", (texto, frase) => {
    expect(motivo("meta_error", texto)).toMatch(frase);
  });

  it("código de UM dígito (4, limite de pedidos): frase própria, não a do canal", () => {
    const m = motivo("meta_error", "meta_4: (#4) Application request limit reached");
    expect(m).toBe("The connection with the Official WhatsApp reached its request limit for now. Try again later.");
    expect(m).not.toMatch(CONEXAO);
  });

  it("código de um dígito sem frase nossa: o texto do provedor com o código", () => {
    expect(motivo("meta_error", "meta_1: An unknown error occurred")).toBe("(#1) An unknown error occurred");
  });

  it("o texto do provedor sai com no máximo 300 caracteres", () => {
    const m = motivo("meta_error", `meta_131009: ${"x ".repeat(400)}`);
    expect(m.startsWith("(#131009) x x")).toBe(true);
    expect(m.length).toBeLessThanOrEqual(300);
  });

  it("o título da plataforma para código sem frase também sai com no máximo 300 caracteres", () => {
    expect(motivo("131999", "Long title ".repeat(60)).length).toBeLessThanOrEqual(300);
  });

  it("recusa com código e texto do provedor barrado pelo filtro: a genérica", () => {
    expect(motivo("meta_error", "meta_500: connect ECONNREFUSED 10.0.0.5:443")).toBe(GENERICA);
  });

  // DECLARADO no PR: estes dois mudaram de frase. A da plataforma vence a do canal
  // para o código numérico gravado pelo webhook.
  it.each([
    ["131026", "Couldn't deliver: the number doesn't have WhatsApp or the app is outdated."],
    ["131047", "More than 24 hours have passed since the customer's last message: outside the window, only an approved template."],
  ])("webhook %s: a frase da plataforma", (codigo, frase) => {
    expect(motivo(codigo, "Message undeliverable")).toBe(frase);
  });
});

describe("motivoDaFalhaDaMensagem: o texto cru do canal não aparece", () => {
  it("código com frase própria: a frase, não o texto do transporte", () => {
    const m = motivo("channel_session_not_working", "fetch failed http://servico-interno:3000/api/sendText");
    expect(m).toContain("The chosen number isn't connected right now.");
  });

  it.each([
    "fetch failed http://servico-interno:3000/api/sendText",
    "connect ECONNREFUSED 10.0.0.5:3000",
    "getaddrinfo ENOTFOUND servico-interno",
    "request to servico-interno:3000 timed out",
    "canal_x_400: invalid token",
    "canal_x_unknown",
    "Error: boom\n    at enviar (/app/lib/x.ts:10:5)",
  ])("código sem frase + texto cru (%s) cai na genérica", (texto) => {
    expect(motivo("canal_x_error", texto)).toBe(GENERICA);
  });

  it("sem nada gravado: a genérica", () => {
    expect(motivo(null, null)).toBe(GENERICA);
  });
});
