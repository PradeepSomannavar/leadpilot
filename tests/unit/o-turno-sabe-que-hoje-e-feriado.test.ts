import { describe, expect, it } from "vitest";

import {
  blocoDoFeriado,
  feriadoNacionalNoTurno,
  lerFeriadoDoTurno,
} from "@/lib/agent-engine/agent/feriado-nacional";

/** All Souls' Day 2026. */
const FINADOS = "2026-11-02";


const IN_HOLIDAY = new Date("2026-11-02T14:00:00Z");

const IN_VESPERA = new Date("2026-11-01T14:00:00Z");

const DAY_COMMON = new Date("2026-11-04T14:00:00Z");

describe("holidayNationalNoTurno — today and tomorrow, in the organization’s time zone", () => {
  it("national holiday TODAY is said to be on shift", () => {
    const f = feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", null);

    expect(f?.hojeEm).toBe(FINADOS);
    expect(f?.hoje).toBe(true);

    expect(f?.amanha).toBe(false);
  });

  it("holiday eve: the shift learns that TOMORROW is a holiday", () => {


    const f = feriadoNacionalNoTurno(IN_VESPERA, "America/Sao_Paulo", null);

    expect(f?.hoje).toBe(false);
    expect(f?.amanha).toBe(true);
    expect(f?.amanhaEm).toBe(FINADOS);
  });

  it("common day: the shift RECEIVES explicit denial, not silence", () => {


    const f = feriadoNacionalNoTurno(DAY_COMMON, "America/Sao_Paulo", null);

    expect(f).not.toBeNull();
    expect(f?.hoje).toBe(false);
    expect(f?.amanha).toBe(false);
    expect(blocoDoFeriado(f)).toContain("and tomorrow (05/11/2026) are NOT national holidays in Brazil.");
  });

  it("THE TIME ZONE SENDS THE DATE: 9:30 pm on 02/11 in São Paulo is already 03/11 in UTC", () => {
    const instant = new Date("2026-11-03T00:30:00Z");
    expect(instant.toISOString().slice(0, 10)).toBe("2026-11-03");

    const f = feriadoNacionalNoTurno(instant, "America/Sao_Paulo", null);

    expect(f?.hojeEm).toBe(FINADOS);
    expect(f?.hoje).toBe(true);
  });

  it("the time zone of the ORGANIZATION and not that of São Paulo: in Fernando de Noronha it is already 03/11", () => {
    const instant = new Date("2026-11-03T02:30:00Z");

    const sp = feriadoNacionalNoTurno(instant, "America/Sao_Paulo", null);
    const noronha = feriadoNacionalNoTurno(instant, "America/Noronha", null);

    expect(sp?.hoje).toBe(true);
    expect(noronha?.hojeEm).toBe("2026-11-03");
    expect(noronha?.hoje).toBe(false);
    expect(noronha?.amanha).toBe(false);
  });

  it("Invalid spindle DOES NOT drop shift — degrades to product standard", () => {
    expect(() => feriadoNacionalNoTurno(IN_HOLIDAY, "America/Asunción", null)).not.toThrow();
    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "America/Asunción", null)).toEqual(
      feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", null),
    );
  });

  it("organization OUTSIDE Brazil does not receive Brazilian holidays", () => {
    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "Europe/Lisbon", "PT")).toBeNull();
    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "Europe/Lisbon", "pt")).toBeNull();

    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", null)?.hoje).toBe(true);
    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", "")?.hoje).toBe(true);
    expect(feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", "BR")?.hoje).toBe(true);
  });
});

describe("readFeriadoDoTurno — the country comes from the bank, and the reading fails OPEN", () => {

  const databaseWith = (country: string | null) => ({
    query: async () => ({ rows: [{ country: country }] }),
  });

  it("Brazilian organization (null column) receives the fact", async () => {
    const f = await lerFeriadoDoTurno(
      databaseWith(null) as never,
      "org-1",
      IN_HOLIDAY,
      "America/Sao_Paulo",
    );

    expect(f?.hoje).toBe(true);
    expect(f?.hojeEm).toBe(FINADOS);
  });

  it("Portuguese organization does not receive Brazilian holidays", async () => {
    const f = await lerFeriadoDoTurno(
      databaseWith("PT") as never,
      "org-2",
      IN_HOLIDAY,
      "Europe/Lisbon",
    );

    expect(f).toBeNull();
  });

  it("unavailable bank DOES NOT cancel the turn — the block just doesn't enter", async () => {


    const broken = {
      query: async () => {
        throw new Error("relation organizations does not exist");
      },
    };
    const notices: unknown[] = [];
    const log = { warn: (m: string, fields?: unknown) => notices.push(fields) };

    await expect(
      lerFeriadoDoTurno(broken as never, "org-3", IN_HOLIDAY, "America/Sao_Paulo", log as never),
    ).resolves.toBeNull();


    expect(notices).toHaveLength(1);
  });
});

describe("blocoDoFeriado — the text that enters the prompt", () => {
  it("today is a holiday: state the fact, with the date, and say not to promise normal working hours", () => {
    const block = blocoDoFeriado(feriadoNacionalNoTurno(IN_HOLIDAY, "America/Sao_Paulo", null));

    expect(block).toContain("## National holiday");
    expect(block).toContain("Today (02/11/2026) is a national holiday in Brazil");
    expect(block).toContain("normal business hours DON'T apply today");
  });

  it("tomorrow is a holiday: the warning is about the NEXT day, not today", () => {
    const block = blocoDoFeriado(feriadoNacionalNoTurno(IN_VESPERA, "America/Sao_Paulo", null));

    expect(block).toContain("Tomorrow (02/11/2026) is a national holiday in Brazil");
    expect(block).not.toContain("Today (01/11/2026) is a national holiday");
  });

  it("today and tomorrow holidays: just one block, and the two named days", () => {
    const block = blocoDoFeriado({
      hojeEm: FINADOS,
      amanhaEm: "2026-11-03",
      hoje: true,
      amanha: true,
    });

    expect(block.match(/^## National holiday$/gm)).toHaveLength(1);
    expect(block).toContain("Today (02/11/2026) and tomorrow (03/11/2026) are national holidays");
  });

  it("country without Brazilian holidays does not yield any blocks", () => {
    expect(blocoDoFeriado(feriadoNacionalNoTurno(IN_HOLIDAY, "Europe/Lisbon", "PT"))).toBe("");
  });

  it("does not mention internal tool — the block enters the prompt every turn", () => {
    const block = blocoDoFeriado(feriadoNacionalNoTurno(IN_VESPERA, "America/Sao_Paulo", null));

    for (const name of ["update_lead_state", "send_message", "crm_", "business_hours"]) {
      expect(block).not.toContain(name);
    }
  });
});
