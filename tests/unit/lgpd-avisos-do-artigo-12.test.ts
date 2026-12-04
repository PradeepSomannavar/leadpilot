import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import {
  MotivoObrigatorio,
  dentroDoPrazoDeUmMes,
  montarAvisoArt12,
  prazoDeUmMes,
  type AvisoArt12,
} from "@/lib/lgpd/avisos-do-artigo-12";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";

const BRAND: OutputBranding = {
  nome: "Silva & Filhos",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};

const RECEIVED = new Date("2026-09-10T12:00:00Z");
const DEADLINE = prazoDeUmMes(RECEIVED);


function notice(Extra: Partial<AvisoArt12> = {}): AvisoArt12 {
  return {
    desfecho: "apagamento",
    requestId: "abcd1234-ef00-4000-8000-000000000000",
    marca: BRAND,
    perfil: perfilDoPais("PT"),
    prazoDeUmMes: DEADLINE,
    recebidoEm: RECEIVED,


    agora: new Date("2026-09-11T12:00:00Z"),
    ...Extra,
  };
}

describe("the one month period of art. 12th", () => {
  it("is counted from receipt, and the outside date is that of the calendar", () => {
    expect(prazoDeUmMes(new Date("2026-09-10T12:00:00Z")).toISOString()).toBe(
      "2026-10-10T12:00:00.000Z",
    );
  });

  it("a month without this day exists (01/31 → 03/03) — the deadline does not exceed the calendar", () => {


    expect(prazoDeUmMes(new Date("2026-01-31T00:00:00Z")).toISOString()).toBe(
      "2026-03-03T00:00:00.000Z",
    );
  });

  it("within the deadline is until the end of the due date; then, no", () => {
    expect(dentroDoPrazoDeUmMes(RECEIVED, new Date("2026-10-10T23:59:00Z"))).toBe(true);
    expect(dentroDoPrazoDeUmMes(RECEIVED, new Date("2026-10-11T00:00:01Z"))).toBe(false);
  });
});

describe("refusal and extension require written reason", () => {
  it("refusal without reason LANCE — a half-written email is worse than a missing email", () => {
    expect(() => montarAvisoArt12(notice({ desfecho: "recusa", motivo: null }))).toThrow(
      MotivoObrigatorio,
    );
    expect(() => montarAvisoArt12(notice({ desfecho: "recusa", motivo: "   " }))).toThrow(
      MotivoObrigatorio,
    );
  });

  it("extension without reason LANCE", () => {
    expect(() => montarAvisoArt12(notice({ desfecho: "prorrogacao", motivo: undefined }))).toThrow(
      MotivoObrigatorio,
    );
  });

  it("the deletion has no reason to declare — paragraph 3 does not ask for a reason for anything", () => {
    expect(() => montarAvisoArt12(notice({ desfecho: "apagamento" }))).not.toThrow();
  });

  it("with reason, the text gives the reason AND the deadline of one month", () => {
    const t = montarAvisoArt12(
      notice({ desfecho: "recusa", motivo: "a identidade não ficou comprovada nos autos" }),
    );
    expect(t.html).toContain("a identidade não ficou comprovada nos autos");
    expect(t.text).toContain("a identidade não ficou comprovada nos autos");
    expect(t.html).toContain("<p>This notice follows the one-month period from receipt (by 10/10/2026, UTC), as the law requires for a refusal.</p>");
    expect(t.subject).toContain("#abcd1234");
  });

  it("the extension has the reason AND the new date", () => {
    const t = montarAvisoArt12(
      notice({
        desfecho: "prorrogacao",
        motivo: "a terceira pessoa envolvida ainda não respondeu",
        novaData: new Date("2026-11-10T12:00:00Z"),
      }),
    );
    expect(t.html).toContain("a terceira pessoa envolvida ainda não respondeu");
    expect(t.html).toContain("<p><strong>Reason for the extension:</strong> a terceira pessoa envolvida ainda não respondeu</p>");
    expect(t.html).toContain("10/11/2026");
  });

  it("the reason is ESCAPED — it comes from the operator and the email is HTML", () => {
    const t = montarAvisoArt12(
      notice({ desfecho: "recusa", motivo: 'não comprovou: <script>alert("x")</script>' }),
    );
    expect(t.html).not.toContain("<script>alert");
    expect(t.html).toContain("&lt;script&gt;");

    expect(t.text).toContain('<script>alert("x")</script>');
  });
});

describe("the deletion email is honest about the deadline", () => {
  it("within the deadline: affirms compliance, with the deadline", () => {
    const t = montarAvisoArt12(notice({ agora: new Date("2026-09-20T12:00:00Z") }));

    expect(t.html).toContain("<p>Fulfilled within one month of receipt (by 10/10/2026, UTC), as the law requires for erasure.</p>");
    expect(t.text).toContain("Your request was fulfilled within one month of receipt (by");
  });

  it("outside the deadline: DOES NOT state compliance — says when the deadline has passed", () => {

    const t = montarAvisoArt12(notice({ agora: new Date("2026-10-20T12:00:00Z") }));

    expect(t.html, "o e-mail afirmou um prazo que ele não cumpriu").not.toContain(
      "dentro do prazo",
    );
    expect(t.html).toContain("The one-month period from receipt ended on 10/10/2026, UTC; this notice follows the fulfillment of the request.");
    expect(t.text).not.toContain("dentro do prazo");
    expect(t.text).toContain("The one-month period from receipt ended on 10/10/2026, UTC; this notice follows the fulfillment of the request.");
  });
});

describe("the text is OUT OF Brazil — the Brazilian branch left in one piece", () => {
  const source = readFileSync(join(process.cwd(), "lib", "lgpd", "avisos-do-artigo-12.ts"), "utf8");
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

  it("there is no longer `mensagemDoBrasil` or `pt-BR` line in the module", () => {
    expect(code, "o ramo brasileiro do texto voltou").not.toContain("mensagemDoBrasil");
    expect(code, "há linha em pt-BR no módulo do aviso").not.toContain("pt-BR");
  });

  it("the erasure notice is sent in English", () => {
    const t = montarAvisoArt12(notice());

    expect(t.html).toContain('<html lang="en">');
    expect(t.subject).toContain("Your personal data request was fulfilled");
    expect(t.html).not.toContain("LGPD");
    expect(t.text).toContain("Your request to erase personal data was fulfilled");
  });

  it("lawline label comes from PROFILE — `Direito exercido`, not fixed `Base legal`", () => {
    const t = montarAvisoArt12(notice({ desfecho: "recusa", motivo: "pedido duplicado" }));

    expect(t.html).toContain("Right exercised: RGPD art. 15.º");
    expect(t.html, "o rótulo fixo voltou ao e-mail").not.toContain("Legal basis");
    expect(t.text).toContain("Right exercised: RGPD art. 15.º");
  });

  it("country without revised law does not cite any law — not even the Brazilian one", () => {
    const t = montarAvisoArt12(notice({ perfil: { ...perfilDoPais("PT"), lei: null } }));

    expect(t.html).not.toContain("RGPD");
    expect(t.html).not.toContain("Legal basis");
  });

  it("no text bears the name of the product — the client’s brand operates", () => {
    for (const outcome of ["apagamento", "recusa", "prorrogacao"] as const) {
      const t = montarAvisoArt12(
        notice({ desfecho: outcome, motivo: outcome === "apagamento" ? null : "motivo declarado" }),
      );
      expect(t.html).toContain("Silva &amp; Filhos");
      expect(`${t.subject}${t.html}${t.text}`).not.toContain("Deskcomm");
    }
  });

  it("the html is branded in the text tone of the house, not in a loose color", () => {
    const t = montarAvisoArt12(notice());
    expect(t.html).toContain(OUTPUT_NEUTRALS.texto);
  });
});
