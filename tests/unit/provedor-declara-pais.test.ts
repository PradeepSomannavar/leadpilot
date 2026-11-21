import { describe, expect, it } from "vitest";

import { PROVEDORES, PROVEDORES_DE_DECISAO } from "@/lib/ai/pontos/provedores";
import type { PaisDoProvedor, ProvedorSuportado } from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { CONSULTA_DOS_PAISES_EM } from "@/lib/legal/operador";

/** O vocabulário fechado que a cláusula 9 sabe imprimir. */
const VOCABULARIO: readonly PaisDoProvedor[] = ["US", "CN", "UE", "operador", "desconhecido"];

/** O que este teste lê de cada entrada: os dois países e a fonte da declaração. */
type DeclaracaoDePais = Pick<
  ProvedorSuportado,
  "id" | "pais" | "sede" | "paisDeclarado" | "fonteDoPais"
>;

const TODOS: readonly DeclaracaoDePais[] = [
  ...PROVEDORES,
  ...PROVEDORES_DE_DECISAO,
  ...PROVEDORES_DE_SERVICO,
];

describe("o catálogo declara onde o texto é processado", () => {
  it("todo provedor responde à pergunta, mesmo quando a resposta é 'não se sabe'", () => {
    const semResposta = TODOS.filter((p) => p.pais.trim() === "").map((p) => p.id);
    expect(semResposta, "provedor sem `pais` deixa a cláusula de transferência sem resposta").toEqual([]);
  });

  it("`pais` é sempre CÓDIGO do vocabulário fechado — texto livre não entra", () => {
    const fora = TODOS.filter((p) => !VOCABULARIO.includes(p.pais)).map((p) => `${p.id}: ${p.pais}`);
    expect(fora, "use o código de `PaisDoProvedor`, não um país por extenso").toEqual([]);
  });

  it("'desconhecido' e 'operador' não levam fonte; fonte, quando existe, tem URL https e data", () => {
    const problemas: string[] = [];
    for (const p of TODOS) {
      const semPais = p.pais === "desconhecido" || p.pais === "operador";
      if (semPais) {
        if (p.fonteDoPais !== null) problemas.push(`${p.id}: diz "${p.pais}" e ainda assim traz fonte`);
        continue;
      }
      if (p.fonteDoPais === null) continue; // declaração do catálogo — ver o teste abaixo
      if (!/^https:\/\//.test(p.fonteDoPais.url)) problemas.push(`${p.id}: fonte sem URL https`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fonteDoPais.consultadoEm)) {
        problemas.push(`${p.id}: fonte sem data de consulta`);
      }
    }
    expect(problemas).toEqual([]);
  });

  it("`sede` é onde fica a empresa; `paisDeclarado` só existe COM fonte — os dois casos não se misturam", () => {
    const problemas: string[] = [];
    for (const p of TODOS) {
      const temPaisDeVerdade = p.pais !== "desconhecido" && p.pais !== "operador";
      if (temPaisDeVerdade) {
        // Um dos dois tem de carregar o código que a tela e o contrato imprimem.
        if ((p.paisDeclarado ?? p.sede) !== p.pais) {
          problemas.push(`${p.id}: pais "${p.pais}" não é a declaração nem a sede`);
        }
      } else if (p.sede !== null || p.paisDeclarado !== null) {
        problemas.push(`${p.id}: diz "${p.pais}" e ainda assim tem sede/declaração`);
      }
      // Declaração sem documento citável seria afirmação de ninguém.
      if ((p.paisDeclarado !== null) !== (p.fonteDoPais !== null)) {
        problemas.push(`${p.id}: declaração e fonte discordam (${p.paisDeclarado}/${p.fonteDoPais ? "com fonte" : "sem fonte"})`);
      }
    }
    expect(problemas).toEqual([]);

    // E existe pelo menos um caso de cada tipo — senão a régua mede o vazio.
    expect(TODOS.filter((p) => p.paisDeclarado !== null).map((p) => p.id)).toEqual(["deepseek"]);
    expect(TODOS.filter((p) => p.paisDeclarado === null && p.sede !== null).length).toBeGreaterThan(0);
  });

  it("a conferência do catálogo é uma data real — ela data a SEDE, não uma declaração", () => {
    expect(CONSULTA_DOS_PAISES_EM).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const hoje = new Date().toISOString().slice(0, 10);
    expect(
      CONSULTA_DOS_PAISES_EM <= hoje,
      `data de conferência no futuro é fonte inventada (${CONSULTA_DOS_PAISES_EM} > ${hoje})`,
    ).toBe(true);

    const comPais = TODOS.filter((p) => p.pais !== "desconhecido" && p.pais !== "operador");
    expect(comPais.length, "o catálogo não tem nenhum país registrado — a régua mediria o vazio").toBeGreaterThan(0);
  });

  it("a DeepSeek é o caso de transferência para a China, com a fonte da própria empresa", () => {
    const deepseek = PROVEDORES.find((p) => p.id === "deepseek");
    expect(deepseek?.pais).toBe("CN");
    expect(deepseek?.paisDeclarado).toBe("CN");
    expect(deepseek?.fonteDoPais?.url).toContain("deepseek.com");
  });

  it("a data da consulta existe, é uma data de calendário e não está no futuro", () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const problemas: string[] = [];
    for (const p of TODOS) {
      if (!p.fonteDoPais) continue;
      const { consultadoEm } = p.fonteDoPais;
      const data = new Date(`${consultadoEm}T00:00:00Z`);
      if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== consultadoEm) {
        problemas.push(`${p.id}: "${consultadoEm}" não é data de calendário`);
      }
      // Data no futuro quer dizer que ninguém consultou de fato — é o formato
      // mais elegante de fonte inventada.
      if (consultadoEm > hoje) problemas.push(`${p.id}: consulta datada no futuro (${consultadoEm})`);
    }
    expect(problemas).toEqual([]);
  });

  it("gateway e endpoint próprio não fingem saber onde ficam", () => {
    for (const id of ["custom", "requesty"]) {
      const pais = PROVEDORES.find((p) => p.id === id)?.pais;
      expect(["desconhecido", "operador"], `${id} não deveria declarar país`).toContain(pais);
    }
    // E o valor do `custom` diz exatamente "o servidor do operador", não "não sei":
    // a cláusula 9 tem frase própria para ele.
    expect(PROVEDORES.find((p) => p.id === "custom")?.pais).toBe("operador");
  });
});
