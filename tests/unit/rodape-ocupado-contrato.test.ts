import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const CONTRACT = "lib/ui/rodape-ocupado.tsx";
const CASCA = "app/app/_components/AppShell.tsx";
const LAYOUT = "app/app/layout.tsx";

const PIECES = [
  "components/voice/ActiveCallPanel.tsx",
  "components/shell/BarraInferior.tsx",
] as const;


function code(rel: string): string {
  return readFileSync(resolve(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

describe("the contract has three parts", () => {
  it("the shell discounts the occupation BY the contract, and not on its own", () => {
    const casca = code(CASCA);
    expect(casca).toMatch(/from "@\/lib\/ui\/rodape-ocupado"/);
    expect(casca).toMatch(/useOcupacaoDoRodape\(\)/);
    expect(casca).toMatch(/estiloDaReserva\(/);
  });

  it("the reserve comes from a variable, with the `p-6` of the shell as the floor", () => {
    const contract = code(CONTRACT);
    expect(contract).toMatch(/VARIAVEL_DA_OCUPACAO = "--rodape-ocupado"/);
    expect(contract).toMatch(/PISO_DO_RODAPE = 24/);
    expect(contract).toMatch(
      /`max\(\$\{PISO_DO_RODAPE\}px, env\(safe-area-inset-bottom, 0px\), var\(\$\{VARIAVEL_DA_OCUPACAO\}, 0px\)\)`/,
    );
    expect(contract).toMatch(/if \(reserva <= 0\) return undefined/);
  });

  it("the provider wraps the shell AND the call panel", () => {
    const layout = code(LAYOUT);
    const provider = layout.indexOf("<ProvedorDaOcupacaoDoRodape>");
    const voice = layout.indexOf("<VoiceCallProvider>");
    expect(provider, "o provedor não está montado no layout").toBeGreaterThan(-1);
    expect(voice).toBeGreaterThan(-1);
    expect(provider).toBeLessThan(voice);
  });
});

describe("each piece declares what it occupies, in the file that designs it", () => {
  it.each(PIECES)("%s", (peca) => {
    expect(existsSync(resolve(ROOT, peca)), `${peca} não existe`).toBe(true);
    const source = code(peca);

    const own = peca.replace(/[/.]/g, (character) => `\\${character}`);
    expect(source, "a peça não declara o próprio arquivo como dono").toMatch(
      new RegExp(`dono: "${own}"`),
    );


    expect(source).toMatch(/usePecaDoRodape\(/);


    const classes = [...source.matchAll(/className="([^"]*)"/g)].map((m) => m[1] ?? "");
    const positionOwn = classes.filter(
      (classValue) => /\bfixed\b/.test(classValue) && /(?:^|\s)bottom-\d/.test(classValue),
    );
    expect(positionOwn, "a peça voltou a medir o rodapé por conta própria").toEqual([]);
  });
});
