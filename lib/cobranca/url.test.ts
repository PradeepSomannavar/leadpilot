import { describe, expect, it } from "vitest";

import { destinoDaVolta, urlDoHub, urlDoPainelDaEmpresa, urlDoWebhookDaCobranca } from "./url";

describe("urlDoWebhookDaCobranca — provider delivery requires public https", () => {
  it.each([
    ["https público", "https://crm.cliente.com.br", false, "https://crm.cliente.com.br/api/v1/webhooks/cobranca/stripe"],
    ["a barra final sai", "https://crm.cliente.com.br/", false, "https://crm.cliente.com.br/api/v1/webhooks/cobranca/stripe"],
    ["http público: recusado", "http://crm.cliente.com.br", false, null],
    ["placeholder do build: recusado", "https://placeholder.invalid", false, null],
    ["localhost sem o dublê de teste: recusado", "http://localhost:3001", false, null],
    ["⭐ localhost com o dublê de teste ligado: aceito", "http://localhost:3001", true, "http://localhost:3001/api/v1/webhooks/cobranca/stripe"],
    ["vazio", "", true, null],
  ] as const)("%s", (_case, base, acceptsLoopback, expected) => {
    expect(urlDoWebhookDaCobranca(base, "stripe", acceptsLoopback)).toBe(expected);
  });
});

describe("Provider return uses the bridge because session cookies are Strict", () => {
  it("Checkout and portal return through /cobranca/volta, never directly to a protected screen", () => {
    expect(urlDoPainelDaEmpresa()).toMatch(/\/cobranca\/volta\?para=painel$/);
    expect(urlDoHub()).toMatch(/\/cobranca\/volta\?para=hub$/);
  });

  it.each([
    ["para=painel", "/app/settings/billing"],
    ["para=painel&voltou=1", "/app/settings/billing?voltou=1"],
    ["para=hub", "/account-suspended"],
    ["para=hub&voltou=1", "/account-suspended?voltou=1"],
    ["para=contratacao", "/cobranca/contratar?retomar=1"],
    ["para=contratacao&voltou=1", "/cobranca/contratar?retomar=1&voltou=1"],
    ["", "/app/settings/billing"],
  ])("%s → %s", (query, destination) => {
    expect(destinoDaVolta(new URLSearchParams(query))).toBe(destination);
  });

  it("Reflects no query data: an unlisted destination falls back to the dashboard", () => {
    for (const q of ["para=https://evil.example.com", "para=//evil.example.com", "para=/admin", "voltou=javascript:alert(1)&para=HUB"]) {
      expect(["/app/settings/billing", "/app/settings/billing?voltou=1"]).toContain(destinoDaVolta(new URLSearchParams(q)));
    }
  });
});
