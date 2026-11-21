import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { silencioVigente } from "@/lib/inbox/comando-da-conversa";

const FONTE_BRUTA_DO_WORKER = readFileSync(
  join(process.cwd(), "workers/ai-response-worker.ts"),
  "utf8",
);

const FONTE_DO_WORKER = FONTE_BRUTA_DO_WORKER.replace(/\/\*[\s\S]*?\*\//g, "").replace(
  /\/\/.*$/gm,
  "",
);

describe("silêncio pós-handoff: 'infinity' cala os dois motores", () => {
  it("a aritmética que produziu o defeito — o porquê, para ninguém 'simplificar' de volta", () => {
    // Sem esta asserção, o conserto parece paranoia e a próxima pessoa reverte.
    expect(Number.isNaN(new Date("infinity").getTime())).toBe(true);
    expect(new Date("infinity").getTime() > Date.now()).toBe(false);
  });

  it("a regra canônica trata 'infinity' como silêncio vigente e durável", () => {
    const r = silencioVigente("infinity", new Date());
    expect(r.vigente).toBe(true);
    expect(r.duravel).toBe(true);
  });

  it("data ilegível também cala — falha fechada na ação", () => {
    expect(silencioVigente("banana", new Date()).vigente).toBe(true);
  });

  it("mas silêncio COM prazo já vencido não cala — senão a guarda vira permanente", () => {
    // O controle. Sem ele, um conserto que devolvesse `vigente: true` sempre
    // passaria nos casos acima e emudeceria o automático para todo mundo.
    const agora = new Date("2026-08-30T21:00:00Z");
    expect(silencioVigente("2026-08-30T20:00:00Z", agora).vigente).toBe(false);
    expect(silencioVigente("2026-08-30T22:00:00Z", agora).vigente).toBe(true);
    expect(silencioVigente(null, agora).vigente).toBe(false);
  });


  it("a sonda sem comentários ainda enxerga o código — senão ela aprova tudo", () => {
    // Controle: uma limpeza gulosa demais devolveria string vazia, e aí a cerca
    // acima passaria por não achar nada — verde pelo motivo errado.
    expect(FONTE_DO_WORKER).toContain("silenced_post_handoff");
    expect(FONTE_DO_WORKER.length).toBeGreaterThan(1000);
  });

  it("O WORKER USA a regra canônica — a função certa e não chamada deixa o defeito de pé", () => {
    expect(
      /silencioVigente\s*\(/.test(FONTE_DO_WORKER),
      "o worker legado não chama silencioVigente — a guarda voltou a ser cópia local",
    ).toBe(true);
  });

  it("e não voltou a comparar a data crua — a expressão exata que falhava", () => {
    const cru = /new Date\(\s*c\.bot_silenced_until\s*\)/.test(FONTE_DO_WORKER);
    expect(
      cru,
      "o worker voltou a fazer new Date(c.bot_silenced_until) — para 'infinity' isso é NaN e a guarda não dispara",
    ).toBe(false);
  });
});
