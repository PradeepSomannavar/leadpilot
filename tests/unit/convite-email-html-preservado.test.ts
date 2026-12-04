import { describe, expect, it } from "vitest";

import fixture from "@/tests/fixtures/convites-2649-html-main.json";
import type { OutputBranding } from "@/lib/branding/saida";
import { montarTemplateDeAcesso, type ModeloDeAcesso } from "@/lib/email/templates/acesso-gotrue";
import { buildInviteEmail } from "@/lib/email/templates/invite";



const options = {
  inviterName: "Ana",
  orgName: "Equipe sintética",
  role: "agent",
  acceptUrl: "https://crm.example.test/team/accept-invite/token",
  expiresAt: new Date("2026-11-01T12:00:00Z"),
};

describe("Cleaning emails preserves distributed identity", () => {
  it.each(fixture.casos)("$tipo, logo $marca.logoUrl: branded English output", (caseValue) => {
    const brand = caseValue.marca as OutputBranding;
    if (caseValue.tipo === "convite") {
      const current = buildInviteEmail({ ...options, marca: brand });
      expect(current.subject).toContain(brand.nome);
      expect(current.subject).toContain("invited you");
      expect(current.html).toContain("Accept invitation");
      expect(current.text).toContain(options.acceptUrl);
      expect(current.html).toContain("<!doctype html>");
      expect(current.html).toContain(`lang="en"`);
      expect(current.html).toContain(brand.nome.replaceAll("&", "&amp;"));
      expect(JSON.stringify(current)).not.toMatch(/Você foi convidado|convidou você/i);
      if (brand.logoUrl) expect(current.html).toContain(brand.logoUrl.replaceAll("&", "&amp;"));
    } else {
      const current = montarTemplateDeAcesso(caseValue.tipo as ModeloDeAcesso, brand);
      expect(current).toContain("<!doctype html>");
      expect(current).toContain(`lang="en"`);
      expect(current).toContain(brand.nome.replaceAll("&", "&amp;"));
      expect(current).toContain("{{ .TokenHash }}");
      expect(current).not.toMatch(/Confirme seu e-mail|Redefinir sua senha/i);
      if (brand.logoUrl) expect(current).toContain(brand.logoUrl.replaceAll("&", "&amp;"));
    }
  });

  it("the invitation URL does not become an attribute or HTML element, and remains copyable", () => {
    const acceptUrl = 'https://crm.example.test/aceitar?a=1&b="><img src=x onerror=alert(1)>';
    const caseValue = fixture.casos[0];
    if (!caseValue) throw new Error("Falta o caso sintético de convite no fixture da main.");
    const brand = caseValue.marca as OutputBranding;
    const { html, text } = buildInviteEmail({ ...options, marca: brand, acceptUrl });
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("a")?.getAttribute("href")).toBe(acceptUrl);
    expect(doc.querySelector("img[onerror]")).toBeNull();
    expect(doc.querySelector("span")?.textContent).toBe(acceptUrl);
    expect(text).toContain(acceptUrl);
    expect(html).toContain("&amp;b=&quot;&gt;&lt;img");
  });
});
