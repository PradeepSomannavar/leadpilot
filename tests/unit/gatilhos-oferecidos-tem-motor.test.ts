import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const PUBLISH = path.join(RAIZ, "app/api/v1/ai/followup-flows/[id]/publish/route.ts");
const SELETOR = path.join(RAIZ, "app/app/ai/followups/[id]/_components/TriggerConfigControl.tsx");

function kindsComMotor(): string[] {
  const fonte = readFileSync(PUBLISH, "utf8");
  const m = /const KINDS_COM_MOTOR = new Set\(\[([^\]]*)\]\)/.exec(fonte);
  if (m === null) return [];
  return [...m[1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!);
}

function kindsOferecidos(): string[] {
  const fonte = readFileSync(SELETOR, "utf8");
  return [...fonte.matchAll(/<SelectItem value="([a-z_]+)">/g)].map((x) => x[1]!);
}

describe("o seletor de gatilho e o publish falam da mesma lista", () => {
  it("o parser está vivo — controle positivo antes de qualquer conclusão", () => {
    expect(kindsComMotor().length, "não achei KINDS_COM_MOTOR no publish").toBeGreaterThan(0);
    expect(kindsOferecidos().length, "não achei nenhum <SelectItem> no seletor").toBeGreaterThan(0);
  });

  it("⭐ nenhum gatilho oferecido é recusado pelo publish (controle decorativo)", () => {
    const motor = new Set(kindsComMotor());
    const decorativos = kindsOferecidos().filter((k) => !motor.has(k));
    expect(
      decorativos,
      "a tela oferece gatilho que o publish recusa — a pessoa escolhe, salva, e leva 'não está disponível'",
    ).toEqual([]);
  });

  it("⭐ nenhum gatilho com motor fica escondido da tela (capacidade órfã)", () => {
    const oferecidos = new Set(kindsOferecidos());
    const escondidos = kindsComMotor().filter((k) => !oferecidos.has(k));
    expect(
      escondidos,
      "existe motor de enrollment que nenhuma tela alcança — só se chega nele pela API",
    ).toEqual([]);
  });
});
