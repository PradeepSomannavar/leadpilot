import { beforeEach, describe, expect, it, vi } from "vitest";
import { countryProfile } from "@/lib/legal/perfil-do-pais";
import type { OutputBranding } from "@/lib/branding/saida";

const sent = vi.hoisted(() => [] as Array<{ html: string; text: string }>);
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: async (message: { html: string; text: string }) => {
    sent.push(message);
    return { ok: true, id: "email-sintetico" };
  },
}));
import { sendExportEmail } from "@/lib/lgpd/email-delivery";

beforeEach(() => {
  sent.length = 0;
});
const brand: OutputBranding = {
  nome: "Marca sintética",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};

describe("Report links retain URL and language without introducing HTML", () => {
  it.each(["BR", "PT"])("country %s", async (country) => {
    const signedUrl =
      'https://storage.example.test/relatorio?token=a&x="><img src=x onerror=alert(1)>';
    const signedUrlData = signedUrl.replace("relatorio", "dados");
    await sendExportEmail({
      to: "titular@example.test",
      requestId: "pedido-sintetico",
      signedUrl,
      signedUrlDados: signedUrlData,
      expiresAt: new Date("2026-11-01T12:00:00Z"),
      marca: brand,
      perfil: countryProfile(country),
      fuso: "Europe/Lisbon",
    });
    const message = sent[0]!;
    const doc = new DOMParser().parseFromString(message.html, "text/html");
    expect(doc.documentElement.lang).toBe(country === "BR" ? "en" : "en");
    const links = doc.querySelectorAll("a");
    expect(links[0]?.getAttribute("href")).toBe(signedUrl);
    expect(links[1]?.getAttribute("href")).toBe(signedUrlData);
    expect(links[1]?.textContent).toBe(signedUrlData);
    expect(doc.querySelector("img[onerror]")).toBeNull();
    expect(message.text).toContain(signedUrl);
    expect(message.text).toContain(signedUrlData);
  });
});
