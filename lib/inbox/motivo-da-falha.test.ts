import { describe, expect, it } from "vitest";
import { motivoDaFalhaDaMensagem } from "./motivo-da-falha";

const t = (s: string) => s;
const reason = (error_code: string | null, error_message: string | null) =>
  motivoDaFalhaDaMensagem({ error_code, error_message }, t);
const GENERIC = "This message couldn't be sent.";

describe("motivoDaFalhaDaMensagem: our message appears", () => {
  it.each([
    ["pre_go_live", "Automatic sending blocked by the channel's test mode."],
    ["pre_go_live_indisponivel", "We couldn't check the AI's access. No message was sent."],
    ["org_suspensa", "Automatic sending blocked: the organization is suspended."],
  ])("%s shows the message stored by sending", (code, text) => {
    expect(reason(code, text)).toBe(text);
  });

  it("deleted channel: sending message without mentioning automation", () => {
    const m = reason("channel_archived", "This number was removed from the Connections Center.");
    expect(m).toBe("This number was removed from the Connections Center.");
    expect(m).not.toMatch(/automation/);
  });

  it("unknown code title is the only clue and appears", () => {
    expect(reason("131999", "Some new platform failure title."))
      .toBe("Some new platform failure title.");
  });
});

describe("motivoDaFalhaDaMensagem: template rejection states the cause", () => {
  it.each([
    ["template_missing_values: 1", "A template variable's value is missing for this contact."],
    ["canal_x_template_failed: 400 bad [plataforma:132000]", "The values sent don't match the template's variables."],
  ])("generic adapter code + %s", (text, phrase) => {
    expect(reason("canal_x_error", text)).toBe(phrase);
  });

  it("numeric platform code with its own message: Portuguese message, not the title", () => {
    expect(reason("131049", "This message was not delivered to maintain healthy ecosystem engagement."))
      .toMatch(/^WhatsApp limited how many promotions this person receives\./);
  });
});

describe("motivoDaFalhaDaMensagem: template sending prefix", () => {
  const CONNECTION = /Confira a conexão/;

  it("platform code with our message: the message (132000)", () => {
    const m = reason("meta_error", "meta_132000: (#132000) Number of parameters does not match the expected number of params");
    expect(m).toBe("The values sent don't match the template's variables.");
  });

  it("code without our message: provider text with visible code (100, #2659)", () => {
    const m = reason("meta_error", "meta_100: Parameter name is missing or empty");
    expect(m).toBe("(#100) Parameter name is missing or empty");
    expect(m).not.toMatch(CONNECTION);
  });

  it("code already in provider text is not repeated", () => {
    expect(reason("meta_error", "meta_131009: (#131009) Parameter value is not valid"))
      .toBe("(#131009) Parameter value is not valid");
  });

  it.each([
    ["template_missing: promo (pt_BR) isn't in the mirror", /^This template isn't in the number's template list\./],
    ["template_stale: promo changed at Meta since it was configured", /^The template changed on the platform after it was configured\./],
  ])("mirror check: %s has its own message", (text, phrase) => {
    const m = reason("meta_error", text);
    expect(m).toMatch(phrase);
    expect(m).not.toMatch(CONNECTION);
  });



  it.each([
    "meta_erro: buildComponents: slot body espera 'currency', que este montador ainda não sabe montar",
    "meta_erro: build_failed",
  ])("rejection without code (%s): own message without internal text", (text) => {
    const m = reason("meta_error", text);
    expect(m).toBe("We couldn't build the template values for this send. Nothing was sent.");
    expect(m).not.toMatch(/buildComponents|build_failed|Confira a conexão/);
  });



  it.each([
    ["meta_190: Error validating access token: Session has expired", /^Access to the Official WhatsApp expired or was revoked\. Reconnect the number in Connections\.$/],
    ["meta_10: Application does not have permission for this action", /^Permission for this send is missing on the Official WhatsApp\. Review the number's permissions in Connections\.$/],
    ["meta_200: Permissions error", /^Permission for this send is missing on the Official WhatsApp\. Review the number's permissions in Connections\.$/],
  ])("access: %s requests reconnection/permission review", (text, phrase) => {
    expect(reason("meta_error", text)).toMatch(phrase);
  });

  it("SINGLE-digit code (4, request limit): own message, not the channel message", () => {
    const m = reason("meta_error", "meta_4: (#4) Application request limit reached");
    expect(m).toBe("The connection with the Official WhatsApp reached its request limit for now. Try again later.");
    expect(m).not.toMatch(CONNECTION);
  });

  it("single-digit code without our message: provider text with code", () => {
    expect(reason("meta_error", "meta_1: An unknown error occurred")).toBe("(#1) An unknown error occurred");
  });

  it("provider text is limited to 300 characters", () => {
    const m = reason("meta_error", `meta_131009: ${"x ".repeat(400)}`);
    expect(m.startsWith("(#131009) x x")).toBe(true);
    expect(m.length).toBeLessThanOrEqual(300);
  });

  it("platform title for a code without a message is also limited to 300 characters", () => {
    expect(reason("131999", "Long title ".repeat(60)).length).toBeLessThanOrEqual(300);
  });

  it("rejection with code and filtered provider text: generic message", () => {
    expect(reason("meta_error", "meta_500: connect ECONNREFUSED 10.0.0.5:443")).toBe(GENERIC);
  });



  it.each([
    ["131026", "Couldn't deliver: the number doesn't have WhatsApp or the app is outdated."],
    ["131047", "More than 24 hours have passed since the customer's last message: outside the window, only an approved template."],
  ])("webhook %s: platform message", (code, phrase) => {
    expect(reason(code, "Message undeliverable")).toBe(phrase);
  });
});

describe("motivoDaFalhaDaMensagem: raw channel text does not appear", () => {
  it("code with own message: that message, not transport text", () => {
    const m = reason("channel_session_not_working", "fetch failed http://servico-interno:3000/api/sendText");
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
  ])("code without message + raw text (%s) falls back to generic", (text) => {
    expect(reason("canal_x_error", text)).toBe(GENERIC);
  });

  it("nothing recorded: generic message", () => {
    expect(reason(null, null)).toBe(GENERIC);
  });
});
