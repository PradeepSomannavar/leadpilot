import { describe, expect, it } from "vitest";

import { remetenteDaOrganizacaoDeSettings } from "@/lib/email/remetente-da-organizacao";

const EMPTY = { fromName: null, replyTo: null };

describe("Organization sender from settings", () => {
  it("Reads saved name and reply-to from organization branding", () => {
    expect(
      remetenteDaOrganizacaoDeSettings({
        branding: { email_from_name: "Loja da Ana", email_reply_to: "contato@lojadaana.com" },
      }),
    ).toEqual({ fromName: "Loja da Ana", replyTo: "contato@lojadaana.com" });
  });

  it("Trims surrounding whitespace from both fields", () => {
    expect(
      remetenteDaOrganizacaoDeSettings({
        branding: { email_from_name: "  Loja da Ana  ", email_reply_to: "  contato@lojadaana.com " },
      }),
    ).toEqual({ fromName: "Loja da Ana", replyTo: "contato@lojadaana.com" });
  });

  it("An empty field means no configuration, not a value", () => {
    expect(
      remetenteDaOrganizacaoDeSettings({
        branding: { email_from_name: "   ", email_reply_to: "" },
      }),
    ).toEqual(EMPTY);
  });

  it("Malformed reply-to rejects while the name remains valid", () => {
    for (const invalid of ["não é endereço", "sem-arroba.com", "@semlocal.com", "a@b", "x y@z.com"]) {
      expect(
        remetenteDaOrganizacaoDeSettings({
          branding: { email_from_name: "Loja da Ana", email_reply_to: invalid },
        }),
        invalid,
      ).toEqual({ fromName: "Loja da Ana", replyTo: null });
    }
  });

  it("Unexpected jsonb shape falls back to existing empty behavior without throwing", () => {
    const garbage = [
      null,
      undefined,
      42,
      "texto",
      [1, 2],
      {},
      { branding: null },
      { branding: "azul" },
      { branding: [1] },
      { branding: { email_from_name: 7, email_reply_to: { a: 1 } } },
    ];
    for (const entry of garbage) {
      expect(() => remetenteDaOrganizacaoDeSettings(entry)).not.toThrow();
      expect(remetenteDaOrganizacaoDeSettings(entry), JSON.stringify(entry) ?? "undefined").toEqual(
        EMPTY,
      );
    }
  });

  it("Name-only and reply-to-only configurations each resolve independently", () => {
    expect(remetenteDaOrganizacaoDeSettings({ branding: { email_from_name: "Ana" } })).toEqual({
      fromName: "Ana",
      replyTo: null,
    });
    expect(remetenteDaOrganizacaoDeSettings({ branding: { email_reply_to: "a@b.com" } })).toEqual({
      fromName: null,
      replyTo: "a@b.com",
    });
  });

  it("BRANDING fields do not accidentally become a sender", () => {
    expect(
      remetenteDaOrganizacaoDeSettings({
        branding: { app_name: "Loja da Ana", accent_hex: "#b3261e", logo_path: "x/y.png" },
      }),
    ).toEqual(EMPTY);
  });
});
