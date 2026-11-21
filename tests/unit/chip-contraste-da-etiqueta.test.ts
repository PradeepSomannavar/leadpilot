import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  PISO_DE_SEPARACAO_SIMULADA,
  PISOS,
  deltaESimulado,
  melhorFrenteSobre,
  razaoDeContraste,
} from "@/lib/branding/contraste";
import { deltaEOklab } from "@/lib/branding/rampa";
import { NOME_DO_TOM, PALETA_DE_ETIQUETAS, estiloDoChip } from "@/lib/tags/cor-da-etiqueta";

const raiz = process.cwd();
/** O piso a olho nu, o dobro do de dicromacia — a mesma proporção do design system. */
const PISO_A_OLHO_NU = 0.1;

const CORES_DA_CAPTURA_DA_ISSUE = ["#4b60d8", "#6f6f6f", "#1aa494", "#fcb540", "#e35537"];

/** `NOME_DO_TOM` mora na lib desde a #2718, junto da paleta que ele rotula. */
function nomesDosTons(): Record<string, string> {
  return NOME_DO_TOM;
}

function arquivosDe(pasta: string, extensao: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(pasta, { withFileTypes: true })) {
    if (entrada.name === "node_modules") continue;
    const caminho = join(pasta, entrada.name);
    if (entrada.isDirectory()) saida.push(...arquivosDe(caminho, extensao));
    else if (entrada.name.endsWith(extensao)) saida.push(caminho);
  }
  return saida;
}

/** Todo `.tsx` da UI, com o caminho relativo à raiz do repo. */
function arquivosDaUi(): string[] {
  return [...arquivosDe(join(raiz, "app"), ".tsx"), ...arquivosDe(join(raiz, "components"), ".tsx")].map(
    (c) => c.slice(raiz.length + 1),
  );
}

/** Varredura determinística de sRGB em passo 32 (9³ = 729 cores). */
function varreduraDeSrgb(): string[] {
  const passos = [0, 32, 64, 96, 128, 160, 192, 224, 255];
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  const saida: string[] = [];
  for (const r of passos) for (const g of passos) for (const b of passos) saida.push(`#${hex(r)}${hex(g)}${hex(b)}`);
  return saida;
}

/** Verde-água e Vermelho: os dois tons da reprodução da issue. */
function tonsDaReproducao(nomes: Record<string, string>): string[] {
  return PALETA_DE_ETIQUETAS.filter(
    (tom) => /^verde/i.test(nomes[tom] ?? "") || /^vermelh/i.test(nomes[tom] ?? ""),
  );
}

describe("a frente do texto do chip (issue #2373)", () => {
  it("⭐ VERDE-ÁGUA E VERMELHO SÃO TEXTO BRANCO — o defeito da #2373", () => {
    const nomes = nomesDosTons();
    const alvos = tonsDaReproducao(nomes);
    expect(
      alvos.length,
      "paleta sem tom verde/vermelho — a reprodução da issue não existe mais",
    ).toBeGreaterThanOrEqual(2);

    const fora: string[] = [];
    for (const tom of alvos) {
      const nome = nomes[tom] ?? tom;
      const frente = estiloDoChip(tom)?.color;
      const razao = razaoDeContraste(frente ?? "#000000", tom);
      if (frente !== "#ffffff") {
        fora.push(`${nome} (${tom}): chip saiu com frente ${frente ?? "ausente"}, esperado #ffffff`);
      }
      if (razao < PISOS.texto) {
        fora.push(`${nome} (${tom}): frente ${frente ?? "ausente"} dá contraste ${razao.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(fora, `${fora.length} reproduções do defeito: ${fora.join(" | ")}`).toEqual([]);
  });

  it("⭐ cada tom tem NOME, e a frente do chip sai da régua com contraste >= 4,5", () => {
    const nomes = nomesDosTons();
    // Nome ausente = círculo mudo na fileira E falha sem nome na mensagem.
    expect(Object.keys(nomes).sort(), "NOME_DO_TOM saiu da paleta").toEqual([...PALETA_DE_ETIQUETAS].sort());

    // Acumula em vez de parar na primeira reprovação: a sabotagem precisa
    // contar TODOS os tons ruins de uma vez, pelo nome, não só o primeiro.
    const forasDoPiso: string[] = [];
    for (const tom of PALETA_DE_ETIQUETAS) {
      const nome = nomes[tom] ?? tom;
      const estilo = estiloDoChip(tom);
      const frente = estilo?.color;
      if (frente !== melhorFrenteSobre(tom)) {
        forasDoPiso.push(`${nome} (${tom}): frente ${frente ?? "ausente"} não é a da régua (${melhorFrenteSobre(tom)})`);
        continue;
      }
      const razao = razaoDeContraste(frente, tom);
      if (razao < PISOS.texto) {
        forasDoPiso.push(`${nome} (${tom}): frente ${frente} dá contraste ${razao.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(forasDoPiso, `tons fora do piso (${forasDoPiso.length}): ${forasDoPiso.join(" | ")}`).toEqual([]);
  });

  it("⭐ verde e vermelha passam obrigatoriamente — os dois tons da reprodução", () => {
    const nomes = nomesDosTons();
    const daReproducao = tonsDaReproducao(nomes);
    expect(daReproducao.length, "paleta sem tom verde/vermelho — a reprodução da issue não existe mais").toBeGreaterThanOrEqual(2);

    const fora: string[] = [];
    for (const tom of daReproducao) {
      const nome = nomes[tom]!;
      const frente = estiloDoChip(tom)!.color!;
      const razao = razaoDeContraste(frente, tom);
      if (razao < PISOS.texto) {
        fora.push(`${nome} (${tom}): frente ${frente} dá contraste ${razao.toFixed(3)}, abaixo do piso ${PISOS.texto}`);
      }
    }
    expect(fora, `verde/vermelha fora do piso (${fora.length}): ${fora.join(" | ")}`).toEqual([]);
  });

  it("⭐ etiqueta gravada com o tom ANTIGO (#12a594/#e54d2e) também sai com frente #ffffff", () => {
    const fora: string[] = [];
    for (const [antigo, novo] of [["#12a594", "#00655a"], ["#E54D2E", "#cf3716"]] as const) {
      const estilo = estiloDoChip(antigo);
      if (estilo?.backgroundColor !== novo || estilo.color !== "#ffffff") {
        fora.push(`${antigo}: fundo ${String(estilo?.backgroundColor)}, frente ${String(estilo?.color)} (esperado ${novo} + #ffffff)`);
      }
    }
    expect(fora, `etiquetas antigas sem o tom novo (${fora.length}): ${fora.join(" | ")}`).toEqual([]);
  });

  it("⭐ QUALQUER cor gravada também passa — o piso não é privilégio da paleta", () => {
    const amostras = [...CORES_DA_CAPTURA_DA_ISSUE, ...varreduraDeSrgb()];
    const fora: string[] = [];
    let pior = Infinity;
    let piorCor = "";
    for (const cor of amostras) {
      const frente = estiloDoChip(cor)?.color;
      if (!frente) {
        fora.push(`${cor}: o chip não pintou frente`);
        continue;
      }
      const razao = razaoDeContraste(frente, cor);
      if (razao < pior) {
        pior = razao;
        piorCor = cor;
      }
      if (razao < PISOS.texto) fora.push(`${cor}: frente ${frente} dá contraste ${razao.toFixed(3)}`);
    }
    expect(
      fora,
      `${fora.length} de ${amostras.length} cores gravadas fora do piso (pior: ${piorCor} a ${pior.toFixed(3)}): ${fora.slice(0, 8).join(" | ")}`,
    ).toEqual([]);
    // O piso teórico de `max(branco, preto)`: 4,582671 em L (WCAG) = 0,17912.
    expect(pior, "o piso caiu abaixo do mínimo teórico — a régua deixou de escolher o melhor par").toBeGreaterThanOrEqual(4.58);
  });

  it("⭐ o pior par da paleta continua separável — recalculado, a olho nu E sob dicromacia", () => {
    let piorNormal = Infinity;
    let piorDicromacia = Infinity;
    let parNormal: [string, string] = ["", ""];
    let parDicromacia: [string, string] = ["", ""];
    for (let i = 0; i < PALETA_DE_ETIQUETAS.length; i++) {
      for (let j = i + 1; j < PALETA_DE_ETIQUETAS.length; j++) {
        const a = PALETA_DE_ETIQUETAS[i]!;
        const b = PALETA_DE_ETIQUETAS[j]!;
        const normal = deltaEOklab(a, b);
        const dicromacia = deltaESimulado(a, b);
        if (normal < piorNormal) {
          piorNormal = normal;
          parNormal = [a, b];
        }
        if (dicromacia < piorDicromacia) {
          piorDicromacia = dicromacia;
          parDicromacia = [a, b];
        }
      }
    }
    expect(
      piorNormal,
      `pior par a olho nu: ${parNormal[0]} × ${parNormal[1]} = ${piorNormal.toFixed(4)} (< ${PISO_A_OLHO_NU})`,
    ).toBeGreaterThanOrEqual(PISO_A_OLHO_NU);
    expect(
      piorDicromacia,
      `pior par sob dicromacia: ${parDicromacia[0]} × ${parDicromacia[1]} = ${piorDicromacia.toFixed(4)} (< ${PISO_DE_SEPARACAO_SIMULADA})`,
    ).toBeGreaterThanOrEqual(PISO_DE_SEPARACAO_SIMULADA);
  });
});

describe("o caminho único de render do chip", () => {
  it("nenhum uso do chip passa `style=` ou classe de cor — a frente vem da régua", () => {
    let usos = 0;
    for (const arquivo of arquivosDaUi()) {
      const texto = readFileSync(join(raiz, arquivo), "utf8");
      if (!texto.includes("<ChipDeEtiqueta")) continue;
      // `<ChipDeEtiqueta ... >` com estilo próprio sobrescreveria a frente que a
      // régua calculou — é o defeito da #2373 pela porta dos fundos.
      for (const uso of texto.match(/<ChipDeEtiqueta[^>]*>/g) ?? []) {
        usos += 1;
        expect(uso, `${arquivo} passou estilo ao chip: a frente vem da régua, não de quem o usa`).not.toContain(
          "style=",
        );
        expect(uso, `${arquivo} apagou a frente com uma classe de cor`).not.toMatch(
          /\btext-(black|white|foreground|muted)/,
        );
      }
    }
    // Varredura vazia seria um teste verde que não mede nada.
    expect(usos, "nenhum uso de <ChipDeEtiqueta> encontrado — a varredura parou de funcionar").toBeGreaterThan(0);
  });

  it("`estiloDoChip` é importado só pelo chip — ninguém mais pinta cor de etiqueta", () => {
    const importadores: string[] = [];
    for (const arquivo of arquivosDaUi()) {
      const texto = readFileSync(join(raiz, arquivo), "utf8");
      if (texto.includes("estiloDoChip")) importadores.push(arquivo);
    }
    expect(importadores.sort()).toEqual(["components/tags/ChipDeEtiqueta.tsx"]);
  });
});
