import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkG3 } from "@/lib/ai/handoff/triggers";

const TEXTO_SEGURO = "Bom dia! Nosso horário de atendimento é das 9h às 18h.";
const TEXTO_INSEGURO = "Não tenho certeza, preciso verificar isso com a equipe.";

describe("G3 — confiança ausente não é confiança baixa", () => {
  it("resposta SEM citação e sem marcador de incerteza NÃO escala", () => {
    expect(
      checkG3({ confidence: null, outputText: TEXTO_SEGURO, threshold: 0.5 }),
      "sem citação não há medição de similaridade — escalar aqui é o defeito",
    ).toBe(false);
  });

  it("resposta SEM citação MAS com marcador de incerteza escala", () => {
    expect(
      checkG3({ confidence: null, outputText: TEXTO_INSEGURO, threshold: 0.5 }),
      "o outro braço do gate continua vivo: o texto ainda denuncia insegurança",
    ).toBe(true);
  });

  it("citação de similaridade BAIXA continua escalando", () => {
    expect(
      checkG3({ confidence: 0.2, outputText: TEXTO_SEGURO, threshold: 0.5 }),
      "quando HÁ medição e ela é ruim, o sinal é legítimo e não pode ter sido desligado",
    ).toBe(true);
  });

  it("citação de similaridade ALTA não escala", () => {
    expect(checkG3({ confidence: 0.9, outputText: TEXTO_SEGURO, threshold: 0.5 })).toBe(false);
  });

  it("texto hesitante escala MESMO com similaridade alta", () => {
    expect(checkG3({ confidence: 0.95, outputText: TEXTO_INSEGURO, threshold: 0.5 })).toBe(true);
  });

  it("o worker não converte citação ausente em zero", () => {
    const fonte = readFileSync(
      path.join(process.cwd(), "workers/ai-response-worker.ts"),
      "utf8",
    );
    const atribuicao = fonte
      .split("\n")
      .find((l) => l.includes("citations[0]") && l.includes("similarity"));

    expect(atribuicao, "a atribuição da confiança sumiu — este teste perdeu o alvo").toBeDefined();
    expect(
      atribuicao,
      "`?? 0` aqui reintroduz o defeito: ausência de medição vira a pior nota possível",
    ).not.toMatch(/\?\?\s*0/);
  });
});

describe("a classe inteira: ausência de medição não vira zero nos caminhos de IA", () => {
  const DIRETORIOS = ["lib/ai", "lib/agent-engine", "workers", "app/api/v1/ai", "hooks/ai", "app/app/ai"];
  const VOCABULARIO = /(confidence|confianca|confiança|similarity|similaridade|probability|probabilidade|score)/i;
  const INVENTA_ZERO = /\?\?\s*0(?![0-9.])/;

  const ehComentario = (linha: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(linha);

  function arquivosDe(dir: string): string[] {
    const raiz = path.join(process.cwd(), dir);
    if (!existsSync(raiz)) return [];
    const achados: string[] = [];
    for (const entrada of readdirSync(raiz, { withFileTypes: true, recursive: true })) {
      if (!entrada.isFile()) continue;
      if (!/\.(ts|tsx)$/.test(entrada.name) || /\.test\.tsx?$/.test(entrada.name)) continue;
      achados.push(path.join(entrada.parentPath ?? raiz, entrada.name));
    }
    return achados;
  }

  const arquivos = DIRETORIOS.flatMap(arquivosDe);

  it("a varredura enxerga os arquivos (controle positivo)", () => {
    // Sem este caso, um `readdir` que devolvesse vazio faria a cerca passar
    // para sempre — e o zero seria indistinguível de "nada a reprovar".
    expect(arquivos.length, "a varredura não encontrou arquivo nenhum — sonda morta").toBeGreaterThan(50);
    expect(
      arquivos.some((f) => f.endsWith("workers/ai-response-worker.ts")),
      "o arquivo que originou esta cerca precisa estar no conjunto varrido",
    ).toBe(true);
  });

  it("nenhum caminho de IA converte confiança ausente em zero", () => {
    const infratores: string[] = [];
    for (const arquivo of arquivos) {
      const linhas = readFileSync(arquivo, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        if (!ehComentario(linha) && VOCABULARIO.test(linha) && INVENTA_ZERO.test(linha)) {
          infratores.push(`${path.relative(process.cwd(), arquivo)}:${i + 1}  ${linha.trim()}`);
        }
      });
    }
    expect(
      infratores,
      "`?? 0` sobre confiança/score inventa medição onde não houve — use `?? null` " +
        "(doutrina em lib/kanban/card-state.ts). Se o zero for legítimo aqui, " +
        "escreva o porquê na linha e ajuste esta cerca conscientemente.",
    ).toEqual([]);
  });
});
