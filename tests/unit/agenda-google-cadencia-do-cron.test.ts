import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { JANELA_DE_RENOVACAO_MS } from "@/app/api/v1/cron/agenda-google-refresh/route";

const ENTRYPOINT = readFileSync(
  path.join(process.cwd(), "docker/scheduler/entrypoint.sh"),
  "utf8",
);

/** O intervalo em minutos de uma rota, lido do campo de minuto do crontab. */
function intervaloEmMinutos(rota: string): number | null {
  const linha = ENTRYPOINT.split("\n").find(
    (l) => l.includes(`api/v1/cron/${rota}`) && l.includes("|"),
  );
  if (!linha) return null;
  const minuto = linha.split("|")[0]?.trim().split(/\s+/)[0] ?? "";
  if (minuto === "*") return 1;
  const passo = /^\*\/(\d+)$/.exec(minuto);
  if (passo?.[1]) return Number(passo[1]);
  // Minuto fixo (`17 * * * *`) = uma vez por hora.
  if (/^\d+$/.test(minuto)) return 60;
  return null;
}

describe("a cadência das rodadas da agenda do Google", () => {
  it("o CONTROLE: o leitor de cadência funciona numa rota conhecida", () => {
    expect(intervaloEmMinutos("agent-dispatcher")).toBe(1);
    expect(intervaloEmMinutos("contact-phones")).toBe(30);
  });

  it("a renovação roda com FOLGA dentro da janela — senão o token vence entre ticks", () => {
    const janelaEmMinutos = JANELA_DE_RENOVACAO_MS / 60_000;
    const intervalo = intervaloEmMinutos("agenda-google-refresh");
    expect(intervalo).not.toBeNull();
    expect(intervalo!).toBeLessThan(janelaEmMinutos);
  });

  it("o sync retoma paginação mais rápido que a renovação de credenciais", () => {
    const renovacao = intervaloEmMinutos("agenda-google-refresh");
    const sync = intervaloEmMinutos("agenda-google-sync");
    expect(renovacao).not.toBeNull();
    expect(sync).not.toBeNull();
    expect(sync).toBe(1);
    expect(sync).toBeLessThan(renovacao!);
  });

  it("o sync tem prazo maior que o padrão — ele percorre paginação", () => {
    const linha = ENTRYPOINT.split("\n").find((l) => l.includes("api/v1/cron/agenda-google-sync"));
    const prazo = Number(linha?.split("|")[1] ?? 0);
    expect(prazo).toBeGreaterThan(60);
  });
});
