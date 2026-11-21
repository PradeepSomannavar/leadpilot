import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const RAIZ = resolve(__dirname, "../..");
const PASTA = join(RAIZ, "app/app/ai/agents");
const FRASE_EM_INGLES = /(t|traduzir)\("[^"]*agents?[ ".,]/i;

function arquivosDaTela(pasta: string): string[] {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
    const caminho = join(pasta, e.name);
    if (e.isDirectory()) return arquivosDaTela(caminho);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [caminho] : [];
  });
}

describe("Agentes de IA: o texto da tela diz agente", () => {
  const arquivos = arquivosDaTela(PASTA);

  it("a varredura alcança a tela (guarda contra sonda vazia)", () => {
    expect(arquivos.map((a) => relative(PASTA, a))).toEqual(
      expect.arrayContaining(["_components/AgentRowMenu.tsx", "[id]/_components/AgentForm.tsx"]),
    );
  });

  it('nenhum t("…agent…") sobra na pasta', () => {
    const sobras = arquivos.flatMap((arquivo) =>
      readFileSync(arquivo, "utf-8")
        .split("\n")
        .flatMap((linha, i) =>
          FRASE_EM_INGLES.test(linha) ? [`${relative(RAIZ, arquivo)}:${i + 1}: ${linha.trim()}`] : [],
        ),
    );
    expect(sobras).toEqual([]);
  });
});
