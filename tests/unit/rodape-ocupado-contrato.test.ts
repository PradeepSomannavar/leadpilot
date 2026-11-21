import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const CONTRATO = "lib/ui/rodape-ocupado.tsx";
const CASCA = "app/app/_components/AppShell.tsx";
const LAYOUT = "app/app/layout.tsx";

const PECAS = [
  "components/voice/ActiveCallPanel.tsx",
  "components/shell/BarraInferior.tsx",
] as const;

/** O arquivo sem comentários: o que o código diz, não o que o comentário conta. */
function codigo(rel: string): string {
  return readFileSync(resolve(RAIZ, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

describe("o contrato tem as três partes", () => {
  it("a casca desconta a ocupação PELO contrato, e não por conta própria", () => {
    const casca = codigo(CASCA);
    expect(casca).toMatch(/from "@\/lib\/ui\/rodape-ocupado"/);
    expect(casca).toMatch(/useOcupacaoDoRodape\(\)/);
    expect(casca).toMatch(/estiloDaReserva\(/);
  });

  it("a reserva sai de uma variável, com o `p-6` da casca como piso", () => {
    const contrato = codigo(CONTRATO);
    expect(contrato).toMatch(/VARIAVEL_DA_OCUPACAO = "--rodape-ocupado"/);
    expect(contrato).toMatch(/PISO_DO_RODAPE = 24/);
    expect(contrato).toMatch(
      /`max\(\$\{PISO_DO_RODAPE\}px, env\(safe-area-inset-bottom, 0px\), var\(\$\{VARIAVEL_DA_OCUPACAO\}, 0px\)\)`/,
    );
    expect(contrato).toMatch(/if \(reserva <= 0\) return undefined/);
  });

  it("o provedor envolve a casca E o painel de chamada", () => {
    const layout = codigo(LAYOUT);
    const provedor = layout.indexOf("<ProvedorDaOcupacaoDoRodape>");
    const voz = layout.indexOf("<VoiceCallProvider>");
    expect(provedor, "o provedor não está montado no layout").toBeGreaterThan(-1);
    expect(voz).toBeGreaterThan(-1);
    expect(provedor).toBeLessThan(voz);
  });
});

describe("cada peça declara o que ocupa, no arquivo que a desenha", () => {
  it.each(PECAS)("%s", (peca) => {
    expect(existsSync(resolve(RAIZ, peca)), `${peca} não existe`).toBe(true);
    const fonte = codigo(peca);
    // O dono do número é o arquivo que desenha a peça.
    const proprio = peca.replace(/[/.]/g, (caractere) => `\\${caractere}`);
    expect(fonte, "a peça não declara o próprio arquivo como dono").toMatch(
      new RegExp(`dono: "${proprio}"`),
    );
    // E ela se REGISTRA de verdade: declarar sem registrar deixaria a casca
    // descontando zero, com o número certo escrito no lugar errado.
    expect(fonte).toMatch(/usePecaDoRodape\(/);
    // O número não volta a ser escrito aqui: nada de `bottom-4` numa classe
    // junto de `fixed`.
    const classes = [...fonte.matchAll(/className="([^"]*)"/g)].map((m) => m[1] ?? "");
    const posicaoPropria = classes.filter(
      (classe) => /\bfixed\b/.test(classe) && /(?:^|\s)bottom-\d/.test(classe),
    );
    expect(posicaoPropria, "a peça voltou a medir o rodapé por conta própria").toEqual([]);
  });
});
