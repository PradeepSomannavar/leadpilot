import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";

import {
  EVIDENCIA_DE_ERRO_VAZIA,
  embrulharANavegacao,
  METODOS_DE_NAVEGACAO_REVELADOS,
  digestDoErroDeServidor,
  mensagemDaCaixaNaoRevelada,
  type EvidenciaDoErroDeServidor,
} from "../e2e/helpers/revelacao-nas-cargas";


class PageFalse {

  readonly registro: string[] = [];

  esperas = 0;

  async goto(url: string, options?: { waitUntil?: string }): Promise<{ url: string }> {
    void options;
    this.registro.push(`goto:${url}`);
    return { url };
  }

  async reload(options?: { waitUntil?: string }): Promise<{ url: string }> {
    void options;
    this.registro.push("reload");
    return { url: "" };
  }

  async goBack(options?: { waitUntil?: string }): Promise<{ url: string }> {
    void options;
    this.registro.push("goBack");
    return { url: "" };
  }

  async goForward(options?: { waitUntil?: string }): Promise<{ url: string }> {
    void options;
    this.registro.push("goForward");
    return { url: "" };
  }
}


function pageEmbrulhada(): PageFalse {
  const page = new PageFalse();
  embrulharANavegacao(page as unknown as Page, async () => {
    page.esperas += 1;
    page.registro.push("espera");
  });
  return page;
}

describe("waiting for revelation covers all navigation (issue #884)", () => {
  it("the list names goto, reload, goBack and goForward — no outside methods", () => {
    expect([...METODOS_DE_NAVEGACAO_REVELADOS].sort()).toEqual([
      "goBack",
      "goForward",
      "goto",
      "reload",
    ]);
  });

  it("goBack awaits the reveal — that's why a spec 'returns to the Agenda'", () => {
    const page = pageEmbrulhada();
    return page.goBack().then(() => {
      expect(page.esperas).toBe(1);
      expect(page.registro).toEqual(["goBack", "espera"]);
    });
  });

  it("goForward awaits the reveal", () => {
    const page = pageEmbrulhada();
    return page.goForward().then(() => {
      expect(page.esperas).toBe(1);
    });
  });

  it("goto waits for the reveal", () => {
    const page = pageEmbrulhada();
    return page.goto("/app/agenda").then(() => {
      expect(page.esperas).toBe(1);
    });
  });

  it("reload wait for the reveal", () => {
    const page = pageEmbrulhada();
    return page.reload().then(() => {
      expect(page.esperas).toBe(1);
    });
  });

  it("waiting comes AFTER navigation, never before", () => {
    const page = pageEmbrulhada();
    return page.goBack().then(() => {
      expect(page.registro.indexOf("goBack")).toBeLessThan(page.registro.indexOf("espera"));
    });
  });

  it("waitUntil: commit does not wait — the box does not exist yet", () => {
    const page = pageEmbrulhada();
    return page.goto("/app/agenda", { waitUntil: "commit" }).then(() => {
      expect(page.esperas).toBe(0);
    });
  });

  it("the round trip covers BOTH directions of the navigation stack", () => {
    const page = pageEmbrulhada();
    return page
      .goForward()
      .then(() => page.goBack())
      .then(() => {
        expect(page.esperas).toBe(2);
        expect(page.registro).toEqual(["goForward", "espera", "goBack", "espera"]);
      });
  });

  it("goBack with waitUntil: commit also does not wait — the guard is from the argument", () => {
    const page = pageEmbrulhada();
    return page.goBack({ waitUntil: "commit" }).then(() => {
      expect(page.esperas).toBe(0);
    });
  });
});

describe("the suite test uses the proven wrapper (issue #884)", () => {
  const source = readFileSync(join(__dirname, "../e2e/helpers/test.ts"), "utf8");

  it("test.ts calls embrulharANavigacao with the page", () => {
    expect(source).toMatch(/embrulharANavegacao\(\s*page\s*,/);
  });

  it("test.ts does not wrap hand navigation method", () => {
    const hand = /\.(goto|reload|goBack|goForward)\s*=(?!=)|\[\s*metodo\s*\]\s*=(?!=)/;
    expect(
      source.match(hand)?.[0] ?? null,
      "embrulhe só por `embrulharANavegacao` (revelacao-nas-cargas.ts) — é ele que este teste prova",
    ).toBeNull();
  });
});

describe("the box that didn't reveal because the boundary ended in a server error (#2351)", () => {
  const BOX = 'div[hidden][id^="S:"]';
  const CEILING = 15_000;
  const URL = "http://localhost:3000/app/produtos";

  const SCRIPT_WITH_DIGEST = '$RX=function(b,c,d,e,f){…};;$RX("B:0","DIGEST-SINTETICO-2351")';


  const SCRIPT_WITHOUT_DIGEST = '$RX=function(b,c,d,e,f){…};;$RX("B:0")';

  const evidence = (parcial: Partial<EvidenciaDoErroDeServidor> = {}): EvidenciaDoErroDeServidor => ({
    ...EVIDENCIA_DE_ERRO_VAZIA,
    ...parcial,
  });

  const message = (e: EvidenciaDoErroDeServidor): string =>
    mensagemDaCaixaNaoRevelada({ caixaPendente: BOX, tetoMs: CEILING, url: URL, evidencia: e });

  it("the data-dgst of the marker makes the message say SERVER ERROR and quote the digest", () => {
    const text = message(evidence({ digestsDoMarcador: ["DIGEST-SINTETICO-2351"] }));
    expect(text).toContain("terminou em ERRO DE SERVIDOR");
    expect(text).toContain("DIGEST-SINTETICO-2351");
    expect(text).not.toContain("caixa órfã de verdade");
  });

  it("the digest is also read from the $RX script when the marker has already left the page", () => {
    const text = message(evidence({ scripts: ["requestAnimationFrame(…)", SCRIPT_WITH_DIGEST] }));
    expect(text).toContain("terminou em ERRO DE SERVIDOR");
    expect(text).toContain("DIGEST-SINTETICO-2351");
  });

  it("server message enters message when data-msg is at hand", () => {
    const text = message(
      evidence({
        digestsDoMarcador: ["DIGEST-SINTETICO-2351"],
        mensagensDoMarcador: ["Nao consegui ler o catalogo: canceling statement due to statement timeout"],
      }),
    );
    expect(text).toContain("canceling statement due to statement timeout");
  });

  it("the message remains the same as ALWAYS when the boundary just didn't reveal", () => {
    expect(message(evidence({ scripts: [SCRIPT_WITHOUT_DIGEST] }))).toBe(
      `a caixa do streaming SSR (${BOX}) não foi revelada em ${CEILING} ms depois da carga de ${URL} — ` +
        `caixa órfã de verdade (issue #1374).`,
    );
    expect(message(evidence())).toContain("caixa órfã de verdade (issue #1374).");
  });

  it("$RX without digest does not become a server error — React did not return any digest", () => {
    expect(digestDoErroDeServidor(evidence({ scripts: [SCRIPT_WITHOUT_DIGEST] }))).toBeNull();
  });

  it("the digest leaves the marker before the script — that's what the browser has already resolved", () => {
    expect(
      digestDoErroDeServidor(
        evidence({ digestsDoMarcador: ["DO-MARCADOR"], scripts: [SCRIPT_WITH_DIGEST] }),
      ),
    ).toBe("DO-MARCADOR");
  });

  it("test.ts assembles the message by pure function, with the evidence read from the page", () => {
    const source = readFileSync(join(__dirname, "../e2e/helpers/test.ts"), "utf8");
    expect(source).toMatch(/mensagemDaCaixaNaoRevelada\(\{/);
    expect(source).toMatch(/evidenciaDoErroDeServidor\(page\)/);
    expect(
      source.includes("caixa órfã de verdade"),
      "o texto do diagnóstico mora em revelacao-nas-cargas.ts, provado pelo teste unit",
    ).toBe(false);
  });
});
