import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  TETO_DE_LEMBRETES_EXTRAS,
  deMinutos,
  desempacotarLembretes,
  empacotarLembretes,
  lerPassosDoFormulario,
  minutosLivres,
  moldeDoDegrau,
  paraMinutos,
} from "./lembretes";

describe("pack reminders", () => {
  it("the earliest reminder becomes primary; the rest become extras with their own text", () => {
    const r = empacotarLembretes([
      { minutes: 180, body: "Falta pouco" },
      { minutes: 1440, body: "Amanhã tem" },
    ]);
    expect(r.principal).toBe(1440);
    expect(r.corpoPrincipal).toBe("Amanhã tem");
    expect(r.extras).toEqual([180]);
    expect(r.corposExtras).toEqual({ "180": "Falta pouco" });
  });

  it("an extra without text is not mapped — falls back to the factory sentence, not the primary one", () => {
    const r = empacotarLembretes([
      { minutes: 1440, body: "Amanhã tem" },
      { minutes: 180, body: "   " },
    ]);
    expect(r.corposExtras).toEqual({});
  });

  it("a duplicate minute does not produce duplicate notices", () => {
    const r = empacotarLembretes([
      { minutes: 180, body: "a" },
      { minutes: 180, body: "b" },
    ]);
    expect(r.principal).toBe(180);
    expect(r.extras).toEqual([]);
    expect(r.corpoPrincipal).toBe("a");
  });

  it("out-of-range entries disappear; an empty list uses the database default", () => {
    const r = empacotarLembretes([
      { minutes: 5, body: "cedo demais" },
      { minutes: 20_000, body: "convite" },
    ]);
    expect(r.principal).toBe(1440);
    expect(r.extras).toEqual([]);
    expect(r.corpoPrincipal).toBe("");
  });
});

describe("unpack reminders", () => {
  it("builds the editable screen list: primary plus extras with their own text", () => {
    expect(
      desempacotarLembretes({
        reminder_minutes_before: 1440,
        reminder_extra_offsets_minutes: [180, 60],
        reminder_body: "Amanhã",
        reminder_bodies: { "180": "Falta pouco" },
      }),
    ).toEqual([
      { minutes: 1440, body: "Amanhã" },
      { minutes: 180, body: "Falta pouco" },
      { minutes: 60, body: "" },
    ]);
  });
});

describe("reminder step template", () => {
  const type = {
    reminder_minutes_before: 1440,
    reminder_body: "Amanhã tem",
    reminder_bodies: { "180": "Falta pouco, {{nome}}" },
  };

  it("an extra uses its own text", () => {
    expect(moldeDoDegrau(type, 180)).toBe("Falta pouco, {{nome}}");
  });

  it("the primary uses reminder_body", () => {
    expect(moldeDoDegrau(type, 1440)).toBe("Amanhã tem");
  });

  it("an extra without text does NOT inherit the primary text", () => {
    expect(moldeDoDegrau(type, 60)).toBeNull();
  });
});

describe("advance-notice units", () => {
  it("1440 min is 1 day; 180 min is 3 hours", () => {
    expect(deMinutos(1440)).toEqual({ quantidade: 1, unidade: "dias" });
    expect(deMinutos(180)).toEqual({ quantidade: 3, unidade: "horas" });
    expect(deMinutos(45)).toEqual({ quantidade: 45, unidade: "minutos" });
    expect(paraMinutos(1, "dias")).toBe(1440);
    expect(paraMinutos(3, "horas")).toBe(180);
  });
});

describe("available minutes", () => {
  it("does not suggest a time already in the list", () => {
    expect(minutosLivres([1440, 180])).toBe(60);
  });
});

describe("read form steps", () => {
  it("screen JSON becomes steps; garbage becomes empty", () => {
    expect(lerPassosDoFormulario('[{"minutes":60,"body":"oi"}]')).toEqual([
      { minutes: 60, body: "oi" },
    ]);
    expect(lerPassosDoFormulario("não é json")).toEqual([]);
    expect(lerPassosDoFormulario(null)).toEqual([]);
  });
});

describe("the TypeScript limit matches the CHECK limit", () => {
  it("the constant and database function state the same number", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20260919151100_0329_mensagem_por_lembrete.sql"),
      "utf8",
    );
    expect(sql).toContain(`<= ${TETO_DE_LEMBRETES_EXTRAS}`);
    expect(TETO_DE_LEMBRETES_EXTRAS).toBe(20);
  });
});
