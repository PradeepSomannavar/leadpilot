import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// `process.cwd()` e não `import.meta.url`: sob o vitest o segundo resolveu
// para `/.mailmap` — raiz do sistema —, e o `existsSync` disso é sempre falso.
const CAMINHO = resolve(process.cwd(), ".mailmap");

/** Linha de mapeamento: tem um `<email>` e não começa com `#`. */
function ehMapeamento(linha: string): boolean {
  const t = linha.trim();
  return t !== "" && !t.startsWith("#") && t.includes("<");
}

describe(".mailmap — nenhuma identidade entra sem prova escrita", () => {
  it("o arquivo existe", () => {
    expect(existsSync(CAMINHO), `.mailmap não encontrado em ${CAMINHO}`).toBe(true);
  });

  const linhas = existsSync(CAMINHO)
    ? readFileSync(CAMINHO, "utf8").split("\n")
    : [];

  it("toda linha de mapeamento tem comentário logo acima", () => {
    // Sem este piso o caso passa VAZIO quando o arquivo não é lido — é o
    // defeito que este gate inteiro existe para não repetir.
    expect(
      linhas.filter(ehMapeamento).length,
      "nenhum mapeamento lido: o arquivo sumiu ou o caminho está errado. O piso\n" +
      "é contra o VÁCUO (gate que passa por não enxergar), não uma contagem exata:\n" +
      "remover um mapeamento legítimo não deve reprovar por si só.",
    ).toBeGreaterThanOrEqual(3);
    const orfas: string[] = [];
    linhas.forEach((linha, i) => {
      if (!ehMapeamento(linha)) return;
      // vale o bloco de comentário imediatamente acima, pulando as outras
      // linhas de mapeamento do mesmo bloco (uma pessoa pode ter 2 e-mails)
      let j = i - 1;
      while (j >= 0 && ehMapeamento(linhas[j]!)) j--;
      if (j < 0 || !linhas[j]!.trim().startsWith("#")) orfas.push(linha.trim());
    });
    expect(
      orfas,
      `mapeamento sem comentário de prova acima — quem mapeia diz de onde tirou:\n  ${orfas.join("\n  ")}`,
    ).toEqual([]);
  });

  it("o comentário acima de cada mapeamento nomeia a prova (PR ou API)", () => {
    const semProva: string[] = [];
    linhas.forEach((linha, i) => {
      if (!ehMapeamento(linha)) return;
      // sobe pelo bloco contíguo de comentários imediatamente acima
      const comentario: string[] = [];
      let j = i - 1;
      while (j >= 0 && (ehMapeamento(linhas[j]!) || linhas[j]!.trim().startsWith("#"))) {
        if (linhas[j]!.trim().startsWith("#")) comentario.unshift(linhas[j]!);
        j--;
      }
      const texto = comentario.join("\n");
      if (!/#\d{2,}/.test(texto) && !/\bAPI\b/.test(texto)) semProva.push(linha.trim());
    });
    expect(
      semProva,
      `mapeamento cujo comentário não cita PR nem API — de onde saiu?:\n  ${semProva.join("\n  ")}`,
    ).toEqual([]);
  });

  it("mapeamento sob bloco AGUARDANDO não entra por descuido", () => {
    const presos: string[] = [];
    linhas.forEach((linha, i) => {
      if (!ehMapeamento(linha)) return;
      const comentario: string[] = [];
      let j = i - 1;
      while (j >= 0 && (ehMapeamento(linhas[j]!) || linhas[j]!.trim().startsWith("#"))) {
        if (linhas[j]!.trim().startsWith("#")) comentario.unshift(linhas[j]!);
        j--;
      }
      if (/AGUARDANDO/.test(comentario.join("\n"))) presos.push(linha.trim());
    });
    expect(
      presos,
      "mapeamento sob um bloco marcado AGUARDANDO — a confirmação chegou? então\n" +
        `tire a marca junto, no mesmo commit:\n  ${presos.join("\n  ")}`,
    ).toEqual([]);
  });

  it("nenhuma identidade é mapeada para dois canônicos diferentes", () => {
    const destino = new Map<string, string>();
    const conflitos: string[] = [];
    for (const linha of linhas.filter(ehMapeamento)) {
      const emails = [...linha.matchAll(/<([^>]+)>/g)].map((m) => m[1]!);
      if (emails.length < 2) continue;
      const canonico = emails[0]!;
      for (const antigo of emails.slice(1)) {
        const jaTem = destino.get(antigo);
        if (jaTem && jaTem !== canonico) conflitos.push(`${antigo}: ${jaTem} e ${canonico}`);
        destino.set(antigo, canonico);
      }
    }
    expect(conflitos, `a mesma identidade apontando para duas pessoas:\n  ${conflitos.join("\n  ")}`).toEqual([]);
  });
});
