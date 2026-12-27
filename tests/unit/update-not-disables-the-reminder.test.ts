import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const baseline = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");


function withoutComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}


const block = (() => {
  const i = baseline.indexOf("-- ---- lembrete nasce desligado");
  expect(i, "o bloco do lembrete sumiu do baseline").toBeGreaterThan(-1);
  const rest = baseline.slice(i + 10);
  const j = rest.indexOf("-- ---- ");
  return withoutComments(rest.slice(0, j === -1 ? undefined : j));
})();

describe("reminder survives an update.sh", () => {
  it("the mass shutdown is under guard, not loose", () => {


    expect(block).toMatch(/column_default/);
    expect(block).toMatch(/is distinct from\s+'false'/);
  });

  it("the UPDATE is INSIDE the `if`, not next to it", () => {


    expect(block).toMatch(
      /if v_default is distinct from 'false' then[\s\S]{0,400}update public\.calendar_event_types[\s\S]{0,200}end if;/,
    );
  });

  it("the default is read BEFORE being written", () => {


    const postReading = block.indexOf("select column_default");
    const postWrite = block.indexOf("alter column reminder_enabled set default false");
    expect(postReading, "a leitura do default sumiu").toBeGreaterThan(-1);
    expect(postWrite, "a gravação do default sumiu").toBeGreaterThan(-1);
    expect(postReading).toBeLessThan(postWrite);
  });

  it("the default remains false — being born on would enroll everyone", () => {
    expect(block).toMatch(/alter column reminder_enabled set default false/);
  });
});

describe("no other appendage turns off bulk configuration without guard", () => {
  it("there is no `set reminder_enabled = false` loose anywhere in the baseline", () => {
    const whole = withoutComments(baseline);
    const incidents = [...whole.matchAll(/set reminder_enabled = false/g)];
    expect(
      incidents.length,
      "mais de um lugar desliga o lembrete — o segundo não passa pela guarda",
    ).toBe(1);
  });
});
