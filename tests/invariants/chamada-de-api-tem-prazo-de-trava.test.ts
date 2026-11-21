import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

/** `authenticator` é o papel de TODA requisição da API; ele faz `set role` sem reiniciar parâmetros. */
const PAPEIS_DE_API = ["authenticator", "authenticated"] as const;

/** Lê `rolconfig` — o que o banco realmente aplica, não o que o arquivo diz. */
function prazoDe(papel: string): string {
  return sql(`
    select coalesce(array_to_string(rolconfig, ','), '(sem config)')
      from pg_roles where rolname = '${papel}';
  `).trim();
}

function existe(papel: string): boolean {
  return sql(`select count(*) from pg_roles where rolname = '${papel}';`).trim() === "1";
}

const PRESENTES = PAPEIS_DE_API.filter(existe);

describe("prazo de trava nos papéis da API", () => {
  it("CONTROLE: há pelo menos um papel de API para medir", () => {
    // Guarda de vacuidade: sem ela, um banco sem nenhum dos papéis faria o
    // `for` abaixo não gerar caso algum — e um `describe` sem casos passa.
    expect(PRESENTES.length, `nenhum de ${PAPEIS_DE_API.join(", ")} existe neste banco`).toBeGreaterThan(0);
  });

  for (const papel of PRESENTES) {
    it(`⛔ ${papel} NÃO espera para sempre por uma trava`, () => {
      expect(
        prazoDe(papel),
        `O papel ${papel} está sem lock_timeout. No Postgres o padrão é 0 — esperar\n` +
          `para sempre. Chamado por uma tela que desiste em 10s, isso vira consulta\n` +
          `órfã segurando a fila, e o clique seguinte empilha atrás: foi assim que o\n` +
          `banco chegou a 357% de CPU em 2026-09-12. Ver a migration 0241.`,
      ).toMatch(/lock_timeout=/);
    });

    it(`o prazo de ${papel} é MENOR que a paciência do cliente`, () => {
      const m = /lock_timeout=(\d+)(m?s)?/.exec(prazoDe(papel));
      expect(m, `sem lock_timeout legível em ${papel}`).not.toBeNull();
      const ms = m![2] === "ms" ? Number(m![1]) : Number(m![1]) * 1000;
      expect(ms, "curto demais: recusaria operação legítima").toBeGreaterThan(500);
      expect(ms, "longo demais: o navegador desiste antes da recusa chegar").toBeLessThan(10_000);
    });
  }

  it("⛔ o WORKER continua podendo esperar — `service_role` fica de fora", () => {
    expect(prazoDe("service_role")).not.toMatch(/lock_timeout=/);
  });
});
