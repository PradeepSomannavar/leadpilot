import { describe, expect, it } from "vitest";

import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";
import {
  codigoDaPlataforma,
  ehLimiteDeVelocidade,
  falhaDoEnvioInteiro,
  fraseDaFalha,
  recusaDoEnvioDeModelo,
} from "./erro-da-plataforma";

describe("Platform code", () => {
  it("Direct official channel: the number comes in error_code", () => {
    expect(codigoDaPlataforma("131050", "Unable to deliver")).toBe("131050");
  });

  it("Partner webhook: adapter label in error_code and number at the start of text", () => {
    expect(codigoDaPlataforma("zernio_error", "131049 — Healthy ecosystem — …")).toBe("131049");
  });

  it("Synchronous rejection: the marker wins over the leading HTTP status", () => {
    expect(
      codigoDaPlataforma("zernio_error", "zernio_template_failed: 400 platform_api_error: x [plataforma:132015]"),
    ).toBe("132015");
    expect(codigoDaPlataforma("zernio_error", "zernio_template_failed: 400 INVALID_TEMPLATE_PARAMS: faltam")).toBe(
      "INVALID_TEMPLATE_PARAMS",
    );
  });

  it("Synchronous template rejection: code follows the channel prefix", () => {
    expect(codigoDaPlataforma("meta_error", "meta_132000: (#132000) Number of parameters does not match")).toBe("132000");
    expect(codigoDaPlataforma("datafy_error", "datafy_132015: Template is paused")).toBe("132015");
    expect(codigoDaPlataforma("meta_error", "meta_4: (#4) Application request limit reached")).toBe("4");
    expect(codigoDaPlataforma("meta_error", "meta_erro: build_failed")).toBeNull();
    expect(codigoDaPlataforma("zernio_error", "zernio_template_failed: timeout")).toBeNull();
  });

  it("This system's preflight rejection", () => {
    expect(codigoDaPlataforma("zernio_error", 'template_not_approved: "x" (es) está PAUSED')).toBe("template_not_approved");
  });

  it("Without any code: null", () => {
    expect(codigoDaPlataforma("send_failed", "timeout")).toBeNull();
    expect(codigoDaPlataforma(null, null)).toBeNull();
  });
});

describe("Whole-send failure", () => {
  it("Paused template, restricted number and payment stop the campaign", () => {
    for (const c of ["132015", "132016", "131048", "131042", "368", "message_allowance_exceeded", "template_not_approved"]) {
      expect(falhaDoEnvioInteiro(c), c).toBe(true);
    }
  });

  it("PERSON-specific issues do not stop it: marketing opt-out, no WhatsApp or promotion limit", () => {
    for (const c of ["131050", "131026", "131049", "130472", null]) {
      expect(falhaDoEnvioInteiro(c), String(c)).toBe(false);
    }
  });
});

describe("Failure wording", () => {
  it("A known code becomes wording; an unknown code returns raw platform text", () => {
    expect(fraseDaFalha("131050", "x")).toMatch(/The person turned off this company's marketing messages on WhatsApp\./);
    expect(fraseDaFalha("999999", "Algo raro")).toBe("Algo raro");
    expect(fraseDaFalha(null, "  ")).toBeNull();
  });
});

describe("Is rate limiting", () => {
  it("Provider or platform slowdown requests requeue the message", () => {
    expect(ehLimiteDeVelocidade("130429", "130429 Rate limit hit")).toBe(true);
    expect(ehLimiteDeVelocidade(null, "zernio_template_failed: 429 rate_limited: Rate limit exceeded")).toBe(true);
    expect(ehLimiteDeVelocidade(null, "zernio_template_failed: 429 Too Many Requests")).toBe(true);
  });

  it("Real failure is not confused with rate limiting", () => {
    expect(ehLimiteDeVelocidade("131056", "131056 Too many messages")).toBe(false);
    expect(ehLimiteDeVelocidade("131050", "zernio_template_failed: 400 [plataforma:131050]")).toBe(false);
    expect(ehLimiteDeVelocidade("132015", "zernio_template_failed: 400 [plataforma:132015]")).toBe(false);
    expect(ehLimiteDeVelocidade(null, "zernio_template_failed: 400 número +5511987654321 inválido")).toBe(false);
  });
});

describe("recusaDoEnvioDeModelo: the prefix recorded by template sending", () => {
  it.each([
    ["datafy_132000: Parameter mismatch", { codigo: "132000", textoDoProvedor: "Parameter mismatch" }],
    ["meta_100: Parameter name is missing or empty", { codigo: "100", textoDoProvedor: "Parameter name is missing or empty" }],
    ["datafy_erro: build_failed", { codigo: "erro", textoDoProvedor: "build_failed" }],
    ["meta_4: (#4) Application request limit reached", { codigo: "4", textoDoProvedor: "(#4) Application request limit reached" }],
     ["template_missing: promo (pt_BR) isn't in the mirror", { codigo: "template_missing", textoDoProvedor: "promo (pt_BR) isn't in the mirror" }],
  ])("%s", (text, expected) => {
    expect(recusaDoEnvioDeModelo(text)).toEqual(expected);
  });

  it("Provider text is truncated to 300 characters like fraseDaFalha", () => {
    expect(recusaDoEnvioDeModelo(`meta_131009: ${"a".repeat(500)}`)?.textoDoProvedor).toBe("a".repeat(300));
  });

  it.each(["template_missing_values: 1", "400 Bad Request", "131026 — Undeliverable", "", null])(
    "Not a template-send rejection: %s",
    (textLocal) => {
      expect(recusaDoEnvioDeModelo(textLocal)).toBeNull();
    },
  );

  it("Conversation screen: datafy_<n> with and without our wording", () => {
    const t = (s: string) => s;
    expect(motivoDaFalhaDaMensagem({ error_code: "datafy_error", error_message: "datafy_132000: Parameter mismatch" }, t))
      .toBe("The values sent don't match the template's variables.");
    expect(motivoDaFalhaDaMensagem({ error_code: "datafy_error", error_message: "datafy_100: Parameter name is missing or empty" }, t))
      .toBe("(#100) Parameter name is missing or empty");
  });
});

describe("Conversation screen: partner outcome with a code lacking our wording", () => {
  const t = (s: string) => s;
  it.each([
    "131000 — Something went wrong — Message failed to send due to an unknown error.",
    "131053 — Media upload error — Unable to download the media.",
  ])("%s: stored text, not a connection-check message", (textLocal2) => {
    expect(motivoDaFalhaDaMensagem({ error_code: "zernio_error", error_message: textLocal2 }, t)).toBe(textLocal2);
  });

  it("A code with our wording shows that wording (control)", () => {
    expect(motivoDaFalhaDaMensagem({ error_code: "zernio_error", error_message: "131026 — Message undeliverable — x" }, t))
      .toMatch(/^Couldn't deliver:/);
  });

  it("Without the outcome format, channel wording remains for service 500", () => {
    expect(motivoDaFalhaDaMensagem({ error_code: "zernio_error", error_message: "500 Internal Server Error" }, t))
      .toBe("The channel refused to send it. Check the connection in Connections.");
  });
});
