import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


const ROLES_OF_API = ["authenticator", "authenticated"] as const;


function deadlineOf(role: string): string {
  return sql(`
    select coalesce(array_to_string(rolconfig, ','), '(sem config)')
      from pg_roles where rolname = '${role}';
  `).trim();
}

function exists(role: string): boolean {
  return sql(`select count(*) from pg_roles where rolname = '${role}';`).trim() === "1";
}

const PRESENTES = ROLES_OF_API.filter(exists);

describe("lock deadline on API roles", () => {
  it("CONTROL: there is at least one API role to measure", () => {


    expect(PRESENTES.length, `nenhum de ${ROLES_OF_API.join(", ")} existe neste banco`).toBeGreaterThan(0);
  });

  for (const role of PRESENTES) {
    it(`⛔ ${role} DOES NOT wait forever for a lock`, () => {
      expect(
        deadlineOf(role),
        `O papel ${role} está sem lock_timeout. No Postgres o padrão é 0 — esperar\n` +
          `para sempre. Chamado por uma tela que desiste em 10s, isso vira consulta\n` +
          `órfã segurando a fila, e o clique seguinte empilha atrás: foi assim que o\n` +
          `banco chegou a 357% de CPU em 2026-09-12. Ver a migration 0241.`,
      ).toMatch(/lock_timeout=/);
    });

    it(`the deadline of ${role} is LESS than the customer's patience`, () => {
      const m = /lock_timeout=(\d+)(m?s)?/.exec(deadlineOf(role));
      expect(m, `sem lock_timeout legível em ${role}`).not.toBeNull();
      const ms = m![2] === "ms" ? Number(m![1]) : Number(m![1]) * 1000;
      expect(ms, "curto demais: recusaria operação legítima").toBeGreaterThan(500);
      expect(ms, "longo demais: o navegador desiste antes da recusa chegar").toBeLessThan(10_000);
    });
  }

  it("⛔ the WORKER can still wait — `service_role` is left out", () => {
    expect(deadlineOf("service_role")).not.toMatch(/lock_timeout=/);
  });
});
