import { describe, expect, it } from "vitest";

import fixture from "@/tests/fixtures/convites-2649-html-main.json";
import type { MarcaDeSaida } from "@/lib/branding/saida";
import { montarTemplateDeAcesso, type ModeloDeAcesso } from "@/lib/email/templates/acesso-gotrue";
import { buildInviteEmail } from "@/lib/email/templates/invite";

// Gravado contra a main antes do porte, com entradas sintéticas. A extração da
// moldura não autoriza trocar cor, fonte, texto ou idioma de quem já recebia.
const opcoes = {
  inviterName: "Ana",
  orgName: "Equipe sintética",
  role: "agent",
  acceptUrl: "https://crm.example.test/team/accept-invite/token",
  expiresAt: new Date("2026-11-01T12:00:00Z"),
};

describe("limpeza dos e-mails preserva a identidade distribuída", () => {
  it.each(fixture.casos)("$tipo, logo $marca.logoUrl: branded English output", (caso) => {
    const marca = caso.marca as MarcaDeSaida;
    const atual =
      caso.tipo === "convite"
        ? buildInviteEmail({ ...opcoes, marca })
        : montarTemplateDeAcesso(caso.tipo as ModeloDeAcesso, marca);
    if (caso.tipo === "convite") {
      expect(atual.subject).toContain(marca.nome);
      expect(atual.subject).toContain("invited you");
      expect(atual.html).toContain("Accept invitation");
      expect(atual.text).toContain(opcoes.acceptUrl);
      expect(atual.html).toContain("<!doctype html>");
      expect(atual.html).toContain(`lang="en"`);
      expect(atual.html).toContain(marca.nome.replaceAll("&", "&amp;"));
      expect(JSON.stringify(atual)).not.toMatch(/Você foi convidado|convidou você/i);
      if (marca.logoUrl) expect(atual.html).toContain(marca.logoUrl.replaceAll("&", "&amp;"));
    } else {
      expect(atual).toContain("<!doctype html>");
      expect(atual).toContain(`lang="en"`);
      expect(atual).toContain(marca.nome.replaceAll("&", "&amp;"));
      expect(atual).toContain("{{ .TokenHash }}");
      expect(atual).not.toMatch(/Confirme seu e-mail|Redefinir sua senha/i);
      if (marca.logoUrl) expect(atual).toContain(marca.logoUrl.replaceAll("&", "&amp;"));
    }
  });

  it("a URL do convite não vira atributo nem elemento HTML, e continua copiável", () => {
    const acceptUrl = 'https://crm.example.test/aceitar?a=1&b="><img src=x onerror=alert(1)>';
    const caso = fixture.casos[0];
    if (!caso) throw new Error("Falta o caso sintético de convite no fixture da main.");
    const marca = caso.marca as MarcaDeSaida;
    const { html, text } = buildInviteEmail({ ...opcoes, marca, acceptUrl });
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("a")?.getAttribute("href")).toBe(acceptUrl);
    expect(doc.querySelector("img[onerror]")).toBeNull();
    expect(doc.querySelector("span")?.textContent).toBe(acceptUrl);
    expect(text).toContain(acceptUrl);
    expect(html).toContain("&amp;b=&quot;&gt;&lt;img");
  });
});
