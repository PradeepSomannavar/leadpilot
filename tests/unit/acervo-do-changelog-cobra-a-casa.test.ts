import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  candidataDoAcervo,
  candidatasDoPr,
  medir,
  tetoDoAgente,
  vereditoDoAcervo,
  type Medida,
} from "@/lib/release/cabe-na-tela";
import type { Fragmento } from "@/lib/release/fragmento";

const ROOT = process.cwd();
const RAW = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
const AGENT_SH = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit", "agent.sh"), "utf8");
const CI = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const CEILING = tetoDoAgente(AGENT_SH);


function sintetico(bytesOfBody: number, attention: string | null = null): Fragmento {
  return {
    arquivo: "sintetico.md",
    impacto: attention === null ? "nada_mudou" : "exige_acao",
    secao: "corrigido",
    titulo: "fragmento sintético",
    corpo: "x".repeat(Math.max(1, bytesOfBody)),
    atencao: attention,
  };
}

function measureAcervo(bytesOfBody: number, attention: string | null = null): Medida {
  const candidate = candidataDoAcervo(RAW, [sintetico(bytesOfBody, attention)]);
  expect(candidate, "candidataDoAcervo devolveu null com fragmento na mão").not.toBeNull();
  return medir(candidate!, AGENT_SH);
}

function bodyToFinishIn(target: number): number {
  const base = 1000;
  const endBase = measureAcervo(base).fim;
  return base + (target - endBase);
}

describe("the measurement of the .changes/ collection left PR and is still alive", () => {
  describe("1. the ruler is still ALIVE", () => {
    it("positive control: small collection passes, without warning", () => {
      const m = measureAcervo(bodyToFinishIn(CEILING - 20_000));
      expect(m.cabe).toBe(true);
      expect(m.completa, "sem `completa` a segunda régua não está sendo exercida").toBe(true);
      const v = vereditoDoAcervo(m);
      expect(v.reprova).toBe(false);
      expect(v.avisa, `folga ${m.folga} B contra seção de ${m.tamanhoDaSecao} B`).toBe(false);
    });

    it("collection that goes beyond the ceiling REPROVA — it's the defect of 20/09 with the right actor", () => {
      const m = measureAcervo(bodyToFinishIn(CEILING + 2_686));
      expect(m.cabe, `fim ${m.fim} contra teto ${m.teto}`).toBe(false);
      expect(vereditoDoAcervo(m).reprova).toBe(true);
    });

    it("the blind strip also fails: it fits in bytes and the history DOES NOT reach the installed", () => {
      const m = measureAcervo(bodyToFinishIn(CEILING));
      expect(m.cabe, "controle: este caso só vale se a conta de bytes PASSAR").toBe(true);
      expect(m.completa, "a segunda régua morreu: só a conta de bytes sobrou").toBe(false);
      expect(vereditoDoAcervo(m).reprova).toBe(true);
    });

    it("the third ruler is on: the manual action warning is measured, and survives the cut", () => {
      const m = measureAcervo(2_000, "Rode `docker compose pull` antes de subir.");
      expect(m.avisoSobrevive, "a régua do aviso não foi exercida: veio `null` com bloco presente").not.toBeNull();
      expect(m.avisoSobrevive).toBe(true);
    });
  });

  describe("2. advance notice has a DERIVED ruler, never typed", () => {
    it("warns you when another cycle the size of this one would not fit", () => {
      const m = measureAcervo(bodyToFinishIn(CEILING - 5_000));
      expect(m.cabe).toBe(true);
      expect(m.tamanhoDaSecao).toBeGreaterThan(m.folga);
      expect(vereditoDoAcervo(m).avisa).toBe(true);
    });

    it("the ruler is the collection, and only it: no constant number decides the warning", () => {
      const base: Medida = {
        nome: "sintética",
        conserto: "",
        teto: 1_000,
        fim: 900,
        folga: 100,
        tamanhoDaSecao: 101,
        cabe: true,
        completa: true,
        avisoSobrevive: null,
      };
      expect(vereditoDoAcervo(base).avisa, "folga 100 < seção 101: dobrar estoura").toBe(true);
      expect(
        vereditoDoAcervo({ ...base, tamanhoDaSecao: 99 }).avisa,
        "folga 100 > seção 99: dobrar ainda cabe",
      ).toBe(false);
    });

    it("Those who have already failed do not receive a warning — red does not turn into yellow", () => {
      const m = measureAcervo(bodyToFinishIn(CEILING + 1_000));
      const v = vereditoDoAcervo(m);
      expect(v.reprova).toBe(true);
      expect(v.avisa).toBe(false);
    });
  });

  describe("3. the ruler remains ON in the CI, outside of pull_request", () => {
    const verify = (() => {
      const start = CI.indexOf("\n  verify-parte:\n");
      expect(start, "o job verify-parte sumiu do ci.yml").toBeGreaterThan(-1);
      const rest = CI.slice(start + 1);
      const end = rest.slice(1).search(/\n {2}[a-zA-Z0-9_-]+:\n/);
      return end < 0 ? rest : rest.slice(0, end + 1);
    })();

    it("positive control: the cut got the job that runs the suite", () => {
      expect(verify).toContain("pnpm test:unit");
      expect(verify.length).toBeGreaterThan(500);
    });

    it("the alias exists in package.json and points to the script", () => {


      expect(PKG.scripts["release:acervo-cabe"]).toMatch(/scripts\/acervo-cabe-na-tela\.ts/);
    });

    it("the script exists on disk", () => {
      expect(fs.existsSync(path.join(ROOT, "scripts/acervo-cabe-na-tela.ts"))).toBe(true);
    });

    it("verify invokes the guard by ANY of the two names", () => {
      const invoca =
        /pnpm release:acervo-cabe/.test(verify) || /tsx scripts\/acervo-cabe-na-tela\.ts/.test(verify);
      expect(
        invoca,
        "nenhum passo do verify-parte chama a medição do acervo: ela saiu do PR e não ficou em lugar nenhum",
      ).toBe(true);
    });

    it("and invokes it OUTSIDE pull_request — that's where anyone who sees red can cut release", () => {
      const i = verify.search(/- name: O acervo de \.changes\/ cabe na tela da VPS\?/);
      expect(i, "o passo do acervo sumiu ou foi renomeado").toBeGreaterThan(-1);
      const step = verify.slice(i, i + 400);
      expect(
        step.match(/^\s+if: (.*)$/m)?.[1],
        "em pull_request o autor não pode pagar esta dívida; fora dele, quem a vê corta release",
      ).toBe("matrix.parte == 1 && github.event_name != 'pull_request'");
    });
  });

  describe("4. the ruler remains OUT of the PR path", () => {
    it("no candidate from PR is the one from the archive", () => {
      const names = candidatasDoPr(RAW).map((c) => c.nome);
      expect(names.length, "controle: o caminho do PR ficou sem candidata nenhuma").toBeGreaterThan(0);
      for (const name of names) {
        expect(name, `a candidata do acervo voltou ao caminho do PR: ${name}`).not.toMatch(/\.changes/);
      }
    });

    it("the test that runs in pull_request does not matter the candidate in the collection", () => {


      const ofPr = fs.readFileSync(path.join(ROOT, "tests/unit/changelog-cabe-na-tela-da-vps.test.ts"), "utf8");
      expect(
        ofPr,
        "o teste do PR voltou a medir o acervo — é o vermelho que o autor não pode consertar",
      ).not.toMatch(/candidataDoAcervo/);
    });
  });

  describe("5. the message in red is from the house, not from the taxpayer", () => {
    const SCRIPT = fs.readFileSync(path.join(ROOT, "scripts/acervo-cabe-na-tela.ts"), "utf8");
    const RULE = fs.readFileSync(path.join(ROOT, "lib/release/cabe-na-tela.ts"), "utf8");
    const ACUSACAO = /enxug(?:ue|ar) o corpo d[oa]s fragmentos/i;

    it("the repair of the collection names the owner of the debt — the house, never the PR", () => {
      const c = candidataDoAcervo(RAW, [sintetico(1500)]);
      expect(c, "candidataDoAcervo devolveu null com fragmento na mão").not.toBeNull();
      expect(
        c!.conserto,
        "o conserto do acervo parou de dizer de quem é a dívida",
      ).toMatch(/dívida da casa, não do PR/);
      expect(c!.conserto, "o conserto do acervo voltou a culpar o autor do PR").not.toMatch(ACUSACAO);
    });

    it("no message the PR AUTHOR sees points to .changes/", () => {
      const candidatas = candidatasDoPr(RAW);
      expect(candidatas.length, "controle: o caminho do PR ficou sem candidata").toBeGreaterThan(0);
      for (const c of candidatas) {
        expect(
          c.conserto,
          `a candidata "${c.nome}" manda o autor do PR mexer em .changes/ — fragmento não é dele`,
        ).not.toMatch(/\.changes/);
        expect(c.conserto, `a candidata "${c.nome}" volta a culpar o contribuinte`).not.toMatch(ACUSACAO);
      }
    });

    it("the phrase that accuses does not exist in any file that produces the message", () => {
      expect(RULE, "a régua compartilhada voltou a carregar a acusação").not.toMatch(ACUSACAO);
      expect(SCRIPT, "o CLI do acervo voltou a carregar a acusação").not.toMatch(ACUSACAO);
    });

    it("and the CLI says WHO pays — the phrase that replaces the accusation is there", () => {


      expect(SCRIPT, "o CLI perdeu a frase que separa a dívida da casa da do PR").toMatch(
        /dívida da casa, não de um PR/,
      );
      expect(SCRIPT, "o CLI perdeu o conserto certo: cortar release").toMatch(/CORTAR RELEASE/);
    });
  });
});
