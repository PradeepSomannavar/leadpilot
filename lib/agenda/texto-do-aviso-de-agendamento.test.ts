import { describe, expect, it } from "vitest";

import {
  diaEHora,
  montarAvisoDeAgendamento,
  montarResumoDoDia,
  montarTesteDoAvisoDeAgendamento,
  origemDoAutor,
} from "./texto-do-aviso-de-agendamento";

const BASE = {
  marca: "Clínica Sol",
  idioma: "en" as const,
  cliente: "Maria Souza Pereira",
  servico: "Limpeza de pele",
  inicio: new Date("2026-10-23T13:30:00.000Z"),
  fuso: "America/Sao_Paulo",
  profissional: "Ana Lima",
};

describe("build appointment notice", () => {
  it("includes first name, service, local day and time, professional, and origin", () => {
    const text = montarAvisoDeAgendamento({ ...BASE, evento: "appointment.created", origem: "ai" });
    expect(text.split("\n")[0]).toBe("📅 Clínica Sol: new appointment");
    expect(text).toContain("Client: Maria");
    expect(text).not.toMatch(/Souza|Pereira/);
    expect(text).toContain("Service: Limpeza de pele");
    expect(text).toMatch(/When: .*10\/23.*10:30/);
    expect(text).toContain("Professional: Ana");
    expect(text).not.toContain("Lima");
    expect(text).toContain("Source: AI");
  });

  it("the time uses the COMPANY timezone, not the server's", () => {
    const text = montarAvisoDeAgendamento({
      ...BASE,
      fuso: "America/Manaus",
      evento: "appointment.created",
      origem: "user",
    });
    expect(text).toContain("09:30");
    expect(text).toContain("Source: Team");
  });

  it("rescheduled and cancelled have their own titles and icons", () => {
    expect(montarAvisoDeAgendamento({ ...BASE, evento: "appointment.rescheduled", origem: "google" })).toMatch(
      /^🔁 Clínica Sol: appointment rescheduled[\s\S]*Source: Google Calendar/,
    );
    expect(montarAvisoDeAgendamento({ ...BASE, evento: "appointment.cancelled", origem: "user" })).toMatch(
      /^❌ Clínica Sol: appointment canceled/,
    );
  });

  it("without a customer, service, or professional those lines disappear — time and origin remain", () => {
    const text = montarAvisoDeAgendamento({
      ...BASE,
      cliente: null,
      servico: "   ",
      profissional: null,
      evento: "appointment.created",
      origem: "system",
    });
    expect(text).not.toContain("Client:");
    expect(text).not.toContain("Service:");
    expect(text).not.toContain("Professional:");
    expect(text).toContain("When:");
    expect(text).toContain("Source: System");
  });

  it("the brand comes from the caller — never hardcoded", () => {
    const text = montarAvisoDeAgendamento({ ...BASE, marca: "Studio X", evento: "appointment.created", origem: "ai" });
    expect(text.startsWith("📅 Studio X:")).toBe(true);
  });


  it("an invalid timezone does not break the notice: falls back to UTC", () => {
    expect(diaEHora(BASE.inicio, "Fuso/Inexistente", "en")).toContain("13:30");
  });
});

describe("author origin", () => {
  it("recognizes all five origins and treats everything else as system", () => {
    expect(origemDoAutor("ai")).toBe("ai");
    expect(origemDoAutor("user")).toBe("user");
    expect(origemDoAutor("google")).toBe("google");
    expect(origemDoAutor("contact")).toBe("contact");
    expect(origemDoAutor("sync")).toBe("system");
    expect(origemDoAutor(undefined)).toBe("system");
  });
});

describe("build daily summary", () => {
  it("lists in time order with the total and overnight changes", () => {
    const text = montarResumoDoDia({
      marca: "Clínica Sol",
      idioma: "en",
      fuso: "America/Sao_Paulo",
      dia: new Date("2026-10-23T10:10:00.000Z"),
      agenda: [
        { inicio: new Date("2026-10-23T17:00:00.000Z"), cliente: "João Silva", servico: "Follow-up", profissional: null },
        { inicio: new Date("2026-10-23T12:00:00.000Z"), cliente: "Maria Souza", servico: "Limpeza", profissional: "Ana Lima" },
      ],
      daNoite: [{ evento: "appointment.created", inicio: new Date("2026-10-24T12:00:00.000Z"), cliente: "Pedro Alves" }],
    });
    const rows = text.split("\n");
    expect(rows[0]).toMatch(/^☀️ Clínica Sol: today's schedule \(.*10\/23\)$/);
    const nine = rows.findIndex((l) => l.startsWith("09:00"));
    const fourteen = rows.findIndex((l) => l.startsWith("14:00"));
    expect(nine).toBeGreaterThan(0);
    expect(fourteen).toBeGreaterThan(nine);
    expect(rows[nine]).toBe("09:00 · Maria · Limpeza · with Ana");
    expect(rows[fourteen]).toBe("14:00 · João · Follow-up");
    expect(text).toContain("Total: 2");
    expect(text).toContain("Overnight (10 p.m. to 7 a.m.):");
    expect(text).toMatch(/• new appointment · .* · Pedro/);
  });

  it("an empty day states there are no appointments, with zero total", () => {
    const text = montarResumoDoDia({
      marca: "Clínica Sol",
      idioma: "en",
      fuso: "America/Sao_Paulo",
      dia: new Date("2026-10-23T10:10:00.000Z"),
      agenda: [],
      daNoite: [],
    });
    expect(text).toContain("No appointments for today.");
    expect(text).toContain("Total: 0");
    expect(text).not.toContain("Overnight");
  });
});

describe("build appointment notice test", () => {
  it("states that it is a test and what will arrive", () => {
    const text = montarTesteDoAvisoDeAgendamento({ marca: "Clínica Sol", idioma: "en" });
    expect(text).toContain("Clínica Sol: appointment alert test");
    expect(text).toContain("At 7 a.m. the day's summary arrives.");
  });
});
