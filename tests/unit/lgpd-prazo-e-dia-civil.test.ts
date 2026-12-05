
import { readFileSync, readdirSync, statSync, type Dirent } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

import {
  computeDueAt,
  windowCutoff,
  deadlineDay,
  daysUntilDeadline,
  daysOverdue,
  deadlineEnd,
  hoursUntilDeadline,
  deadlineProgress,
  deadlineInBrazil,
} from "@/lib/lgpd/sla";
import { computeRiskLevel, computeSlaBucket } from "@/lib/lgpd/balde-de-sla";
import { deadlineCount, distanceToDeadline } from "@/lib/lgpd/contagem-do-prazo";

const ROOT = process.cwd();
const DAY_MS = 86_400_000;

function d(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}


function civil(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}


function inArePaulo(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}


function inArePauloWithHour(instant: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}


function stored(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

describe("the due_at column is a calendar day", () => {
  it("computeDueAt returns midnight UTC of the counted business day", () => {

    expect(civil(computeDueAt(d("2026-09-14"), 15))).toBe("2026-10-05");
    expect(computeDueAt(d("2026-09-14"), 15).getUTCHours()).toBe(0);
  });

  it("diaOfDeadline returns the day that the column stores, without depending on the time zone", () => {
    const deadline = computeDueAt(d("2026-09-14"), 15);
    expect(deadlineDay(deadline)).toBe("2026-10-05");
    expect(deadlineDay(deadline.toISOString())).toBe("2026-10-05");
  });

  it("the SAME deadline is the previous day for anyone reading west of UTC — the defect", () => {
    const deadline = computeDueAt(d("2026-09-14"), 15);

    expect(inArePaulo(deadline)).toBe("2026-10-04");

    expect(deadlineDay(deadline)).toBe("2026-10-05");
  });
});

describe("the deadline is not a delay", () => {
  const deadline = computeDueAt(d("2026-09-14"), 15);

  it("is not late at any point on the deadline day", () => {

    for (const hour of [0, 3, 6, 9, 12, 15, 18, 21, 23]) {
      const instant = new Date(deadline.getTime() + hour * 3_600_000);
      expect(daysOverdue(deadline, instant)).toBe(0);
      expect(daysUntilDeadline(deadline, instant)).toBe(0);
    }
  });

  it("in São Paulo it remains zero at 9am and 9pm on the day of the deadline", () => {


    const noveOfMorning = new Date("2026-10-05T12:00:00.000Z");
    expect(inArePaulo(noveOfMorning)).toBe("2026-10-05");
    expect(daysOverdue(deadline, noveOfMorning)).toBe(0);


    const nightOfYesterday = new Date("2026-10-05T00:00:00.000Z");
    expect(inArePaulo(nightOfYesterday)).toBe("2026-10-04");
    expect(daysOverdue(deadline, nightOfYesterday)).toBe(0);
  });

  it("account from the day AFTER the deadline", () => {
    expect(daysOverdue(deadline, new Date("2026-10-06T00:00:00.000Z"))).toBe(1);
    expect(daysOverdue(deadline, new Date("2026-10-06T00:00:00.000Z"))).not.toBe(
      Math.round((new Date("2026-10-06T12:00:00.000Z").getTime() - deadline.getTime()) / DAY_MS) + 1,
    );
    expect(daysOverdue(deadline, new Date("2026-10-07T23:00:00.000Z"))).toBe(2);
    expect(daysOverdue(deadline, new Date("2026-09-20T12:00:00.000Z"))).toBe(-15);
  });

  it("the axis is the same in both directions: sum of calendar days, not milliseconds", () => {

    const deadlineInMonth = computeDueAt(d("2026-09-28"), 5);
    expect(deadlineDay(deadlineInMonth)).toBe("2026-10-05");
    expect(daysOverdue(deadlineInMonth, new Date("2026-10-13T00:00:00.000Z"))).toBe(8);
    expect(daysUntilDeadline(deadlineInMonth, new Date("2026-10-13T00:00:00.000Z"))).toBe(-8);
  });
});

describe("deadlineEmBr writes the day, not the instant", () => {
  const deadline = computeDueAt(d("2026-09-14"), 15); // 2026-10-05T00:00:00Z

  it("formats DD/MM/YYYY from the calendar day", () => {
    expect(deadlineInBrazil(deadline)).toBe("05/10/2026");
  });

  it("the same deadline, formatted with time zone, would be the previous day — the defect measured", () => {
    const withTimezone = deadline.toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    expect(withTimezone).toContain("04/10/2026");
    expect(deadlineInBrazil(deadline)).not.toContain("04/10/2026");
  });
});

describe("illegible value never becomes a delay or an invented deadline", () => {
  it("null/undefined become zero and missing label", () => {
    for (const invalido of [null, undefined, "", "não-é-data"]) {
      expect(daysOverdue(invalido, new Date())).toBe(0);
      expect(daysUntilDeadline(invalido, new Date())).toBe(0);
      expect(deadlineDay(invalido)).toBeNull();
      expect(deadlineInBrazil(invalido)).toBeNull();
    }
  });

  it("an impossible calendar date does not become January of the following year", () => {


    expect(deadlineDay("2026-13-45T00:00:00.000Z")).toBeNull();
  });
});

describe("line SLA bucket does not light up before deadline", () => {
  const received = "2026-09-14T12:00:00.000Z";
  const deadline = computeDueAt(d("2026-09-14"), 15).toISOString();

  const bucketOld = (now: Date): string => {
    const ms = new Date(deadline).getTime() - now.getTime();
    if (ms < 0) return "overdue";
    if (ms < 2 * DAY_MS) return "critical";
    return "ok";
  };

  it("does not say 'Expired' in the 26 hours when the deadline is yet to come", () => {


    const nightVinteHours = new Date("2026-10-05T00:30:00.000Z");
    expect(inArePaulo(nightVinteHours)).toBe("2026-10-04");
    expect(bucketOld(nightVinteHours)).toBe("overdue");
    expect(computeSlaBucket(deadline, received, nightVinteHours)).not.toBe("overdue");
  });

  it("on the day of the deadline it is 'Critical', and 'Overdue' only on the following day", () => {
    const morningDeadline = new Date("2026-10-05T12:00:00.000Z");
    expect(computeSlaBucket(deadline, received, morningDeadline)).toBe("critical");

    const nightDeadline = new Date("2026-10-05T23:30:00.000Z");
    expect(bucketOld(nightDeadline)).toBe("overdue");
    expect(computeSlaBucket(deadline, received, nightDeadline)).toBe("critical");

    const dayNext = new Date("2026-10-06T12:00:00.000Z");
    expect(computeSlaBucket(deadline, received, dayNext)).toBe("overdue");
  });

  it("Missing deadline is 'ok' — anyone who doesn't have a deadline isn't winning anything", () => {
    expect(computeSlaBucket(null, received, new Date("2026-12-01T00:00:00.000Z"))).toBe("ok");
  });
});

describe("the panel's seal and the organization's bucket flipped at the same instant", () => {
  const received = "2026-09-14T12:00:00.000Z";
  const deadline = computeDueAt(d("2026-09-14"), 15).toISOString();


  const badgeOld = (now: Date): string => {
    const ms = new Date(deadline).getTime() - now.getTime();
    if (ms < 0) return "expired";
    if (ms < DAY_MS) return "at_risk";
    return "ok";
  };

  it("does not mark 'Expired' the day before: at 10pm on 10/04 the deadline is tomorrow", () => {

    const nightOfVespera = new Date("2026-10-05T01:00:00.000Z");
    expect(inArePaulo(nightOfVespera)).toBe("2026-10-04");
    expect(badgeOld(nightOfVespera)).toBe("expired");
    expect(computeRiskLevel(deadline, received, nightOfVespera)).not.toBe("expired");

    expect(computeSlaBucket(deadline, received, nightOfVespera)).toBe("critical");
  });

  it("on the day of the deadline it is 'Critical', and 'Overdue' the next day", () => {
    const morningDeadline = new Date("2026-10-05T12:00:00.000Z");
    expect(badgeOld(morningDeadline)).toBe("expired");
    expect(computeRiskLevel(deadline, received, morningDeadline)).toBe("at_risk");

    const dayNext = new Date("2026-10-06T12:00:00.000Z");
    expect(computeRiskLevel(deadline, received, dayNext)).toBe("expired");
  });

  it("missing or illegible deadline is 'ok' — garbage does not appear red on the administrator's panel", () => {
    const afternoon = new Date("2026-10-05T12:00:00.000Z");
    expect(computeRiskLevel(null, received, afternoon)).toBe("ok");
    expect(computeRiskLevel("não-é-data", received, afternoon)).toBe("ok");
  });

  it("the two labels never disagree on 'overdue', in 97 clock hours", () => {
    for (let h = -48; h <= 48; h += 1) {
      const now = new Date(new Date(deadline).getTime() + h * 3_600_000);
      const overdueOrg = computeSlaBucket(deadline, received, now) === "overdue";
      const expiredPanel = computeRiskLevel(deadline, received, now) === "expired";
      expect(
        overdueOrg,
        `divergem em ${h}h: org=overdue ${overdueOrg}, painel=expired ${expiredPanel}`,
      ).toBe(expiredPanel);
    }
  });
});

describe("the 'Dues in' column counts until the END of the day, not until midnight UTC", () => {
  const deadline = computeDueAt(d("2026-09-14"), 15).toISOString();
  const t = (text: string) => text;


  const countOld = (now: Date): string => {
    const hours = Math.trunc((new Date(deadline).getTime() - now.getTime()) / 3_600_000);
    if (hours < 0) return `${Math.abs(hours)}h em atraso`;
    if (hours < 24) return `${hours}h restantes`;
    return `${Math.floor(hours / 24)}d restantes`;
  };

  it("at 9am on the day of the deadline: due today, not '12 hours late'", () => {
    const morning = new Date("2026-10-05T12:00:00.000Z");
    expect(inArePaulo(morning)).toBe("2026-10-05");
    expect(countOld(morning)).toBe("12h em atraso");
    expect(deadlineCount(deadline, "received", t, morning)).toBe("12h remaining");
  });

  it("at 9pm the night before there is still a whole day left", () => {
    const night = new Date("2026-10-05T00:00:00.000Z");
    expect(inArePaulo(night)).toBe("2026-10-04");
    expect(countOld(night)).toBe("0h restantes");
    expect(deadlineCount(deadline, "received", t, night)).toBe("1d remaining");
  });

  it("'overdue' begins in the first full hour after the DAY ends", () => {

    const vinteHours = new Date("2026-10-05T23:00:00.000Z");
    expect(inArePaulo(vinteHours)).toBe("2026-10-05");
    expect(countOld(vinteHours)).toBe("23h em atraso");
    expect(deadlineCount(deadline, "received", t, vinteHours)).toBe("1h remaining");


    const oneHourAfter = new Date("2026-10-06T01:30:00.000Z");
    expect(inArePaulo(oneHourAfter)).toBe("2026-10-05");
    expect(countOld(oneHourAfter)).toBe("25h em atraso");
    expect(deadlineCount(deadline, "received", t, oneHourAfter)).toBe("1h overdue");
  });

  it("the last hour of the deadline day does not contradict the seal (21:00 to 21:59 São Paulo)", () => {
    for (const minute of [0, 1, 15, 30, 45, 59]) {
      const instant = new Date(Date.UTC(2026, 9, 6, 0, minute, 30));
      expect(inArePaulo(instant)).toBe("2026-10-05");

      expect(computeRiskLevel(deadline, deadline, instant)).toBe("expired");

      expect(deadlineCount(deadline, "received", t, instant)).toBe("1h overdue");
      expect(computeSlaBucket(deadline, deadline, instant)).toBe("overdue");
    }
  });

  it("the line and the seal never disagree on 'overdue', hour by hour in 97 hours", () => {


    for (let h = -48; h <= 48; h += 1) {
      for (const minute of [0, 30]) {
        const instant = new Date(new Date(deadline).getTime() + h * 3_600_000 + minute * 60_000);
        const rowSaysDelay = deadlineCount(deadline, "received", t, instant).includes("overdue");
        const badgeSaysWon = computeRiskLevel(deadline, deadline, instant) === "expired";
        expect(
          rowSaysDelay,
          `divergem em ${instant.toISOString()}: linha=${rowSaysDelay}, selo=${badgeSaysWon}`,
        ).toBe(badgeSaysWon);
      }
    }
  });

  it("the finished order and the illegible deadline have nothing to say", () => {
    const now = new Date("2026-10-05T12:00:00.000Z");
    for (const status of ["completed", "failed"] as const) {
      expect(deadlineCount(deadline, status, t, now)).toBe("—");
    }
    expect(deadlineCount(null, "received", t, now)).toBe("—");
    expect(deadlineCount("não-é-data", "received", t, now)).toBe("—");
  });

  it("the vocabulary did not gain any new words", () => {


    const forms = new Set<string>();
    for (let h = -96; h <= 96; h += 1) {
      const instant = new Date(new Date(deadline).getTime() + h * 3_600_000);
      forms.add(deadlineCount(deadline, "received", t, instant));
    }
    const withoutNumber = (s: string) => s.replace(/^\d+[hd] /, "").trim();
    expect([...new Set([...forms].map(withoutNumber))].sort()).toEqual(["overdue", "remaining"]);
  });

  it("the injected translator is used, with the sentence as literal", () => {
    const call: string[] = [];
    const coletor = (text: string) => {
      call.push(text);
      return `[${text}]`;
    };
    const turn = new Date("2026-10-06T01:30:00.000Z");
    expect(deadlineCount(deadline, "received", coletor, turn)).toBe("1h [overdue]");
    expect(call).toEqual(["overdue"]);
  });
});

describe("the organization list label measures to the END of the deadline day", () => {
  const received = "2026-09-14T12:00:00.000Z";
  const deadline = computeDueAt(d("2026-09-14"), 15).toISOString();
  const t = (text: string) => text;

  const labelOld = (now: Date): string => {
    const diffMs = new Date(deadline).getTime() - now.getTime();
    if (diffMs < 0) {
      const overD = Math.floor(Math.abs(diffMs) / DAY_MS);
      return overD > 0 ? `${overD}d atrasado` : "overdue today";
    }
    const diffD = Math.floor(diffMs / DAY_MS);
    if (diffD < 1) return `em ${Math.floor(diffMs / 3_600_000)}h`;
    return `em ${diffD}d`;
  };

  it("doesn't say 'late today' before the deadline day is up", () => {


    const vesperaNight = new Date("2026-10-05T01:00:00.000Z");
    expect(inArePaulo(vesperaNight)).toBe("2026-10-04");
    expect(labelOld(vesperaNight)).toBe("overdue today");
    expect(daysOverdue(deadline, vesperaNight)).toBe(0);
    expect(distanceToDeadline(deadline, t, vesperaNight).label).toBe("in 23h");
  });

  it("measures 23 defect hours, one at a time", () => {


    let hoursOfDefect = 0;
    for (let h = -72; h <= 72; h += 1) {
      const now = new Date(new Date(deadline).getTime() + h * 3_600_000);
      if (labelOld(now) === "overdue today" && daysOverdue(deadline, now) === 0) {
        hoursOfDefect++;
      }
    }
    expect(hoursOfDefect).toBe(23);
  });

  it("the turn of the delay is the same as that of the seal, even at the exact moment of the end", () => {
    const end = deadlineEnd(deadline)!;
    expect(inArePaulo(end)).toBe("2026-10-05");
    expect(distanceToDeadline(deadline, t, end).label).toBe("overdue today");
    expect(daysOverdue(deadline, end)).toBe(1);
    expect(computeRiskLevel(deadline, received, end)).toBe("expired");
    expect(computeSlaBucket(deadline, received, end)).toBe("overdue");

    expect(distanceToDeadline(deadline, t, new Date(end.getTime() - 60_000)).label).toBe("in 0h");
  });

  it("the labels remain the four from before, and the 'em Nd' counts until the end", () => {
    const forms = new Set<string>();
    for (let h = -240; h <= 240; h += 1) {
      const now = new Date(new Date(deadline).getTime() + h * 3_600_000);
      forms.add(distanceToDeadline(deadline, t, now).label.replace(/\d+/, "N"));
    }
    expect([...forms].sort()).toEqual(["Nd overdue", "overdue today", "in Nd", "in Nh"].sort());


    const twoDaysBefore = new Date("2026-10-03T12:00:00.000Z");
    expect(labelOld(twoDaysBefore)).toBe("em 1d");
    expect(distanceToDeadline(deadline, t, twoDaysBefore).label).toBe("in 2d");
  });

  it("the urgent became 48h until the end, not 48h until the start", () => {
    const twoDaysBefore = new Date("2026-10-03T12:00:00.000Z");
    expect(distanceToDeadline(deadline, t, twoDaysBefore).urgent).toBe(false);
    const vespera = new Date("2026-10-04T12:00:00.000Z");
    expect(distanceToDeadline(deadline, t, vespera).urgent).toBe(true);
    const late = new Date("2026-10-20T12:00:00.000Z");
    expect(distanceToDeadline(deadline, t, late).urgent).toBe(true);
  });

  it("missing or illegible deadline does not become late or disappear", () => {
    const now = new Date("2026-10-20T12:00:00.000Z");
    expect(distanceToDeadline(null, t, now)).toEqual({ label: "—", urgent: false });
    expect(distanceToDeadline("não-é-data", t, now)).toEqual({
      label: "não-é-data",
      urgent: false,
    });
  });
});




describe("detail screens deadline bar reads end of day, not midnight UTC", () => {
  const received = "2026-09-14T12:00:00.000Z";
  const deadline = computeDueAt(d("2026-09-14"), 15).toISOString(); // 2026-10-05T00:00:00Z


  const progressOld = (now: Date): number => {
    const elapsed = now.getTime() - new Date(received).getTime();
    const total = new Date(deadline).getTime() - new Date(received).getTime();
    return Math.min(1, Math.max(0, total > 0 ? elapsed / total : 0));
  };

  const progressNew = (now: Date): number => deadlineProgress(received, deadline, now);

  it("endOfDeadline is midnight UTC on the day following the save", () => {
    expect(deadlineEnd(deadline)?.toISOString()).toBe("2026-10-06T00:00:00.000Z");

    expect(inArePaulo(deadlineEnd(deadline)!)).toBe("2026-10-05");

    expect(deadlineDay(deadline)).toBe("2026-10-05");

    expect(deadlineEnd(null)).toBeNull();
    expect(deadlineEnd(undefined)).toBeNull();
    expect(deadlineEnd("não-é-data")).toBeNull();
    expect(deadlineEnd("2026-13-45T00:00:00.000Z")).toBeNull();
  });

  it("the bar does not close 100% on the EVE of the deadline", () => {

    const vespera = new Date("2026-10-05T00:00:00.000Z");
    expect(inArePaulo(vespera)).toBe("2026-10-04");
    expect(progressOld(vespera)).toBe(1);
    expect(progressNew(vespera)).toBeLessThan(1);
    expect(progressNew(vespera)).toBeGreaterThan(0.9);
  });

  it("the bar closes at the end of the deadline day", () => {
    const endDoDay = new Date("2026-10-06T00:00:00.000Z");
    expect(inArePaulo(endDoDay)).toBe("2026-10-05");
    expect(progressNew(endDoDay)).toBe(1);

    expect(progressNew(new Date(endDoDay.getTime() - 60_000))).toBeLessThan(1);
  });

  it("the count in days is the SAME as the rest of the module uses", () => {
    const morningDeadline = new Date("2026-10-05T12:00:00.000Z");
    const cPiaAdminOld = Math.floor(
      (new Date(deadline).getTime() - morningDeadline.getTime()) / DAY_MS,
    );
    expect(cPiaAdminOld).toBe(-1);
    expect(daysUntilDeadline(deadline, morningDeadline)).toBe(0);
    expect(computeRiskLevel(deadline, received, morningDeadline)).toBe("at_risk");
    expect(computeSlaBucket(deadline, received, morningDeadline)).toBe("critical");
  });

  it("the night before the module says 'win today' — it's the UTC axis, and it's on purpose", () => {
    const vesperaNight = new Date("2026-10-05T01:00:00.000Z");
    expect(inArePaulo(vesperaNight)).toBe("2026-10-04");
    const cPiaAdminOld = Math.floor(
      (new Date(deadline).getTime() - vesperaNight.getTime()) / DAY_MS,
    );
    expect(cPiaAdminOld).toBe(-1);
    expect(daysUntilDeadline(deadline, vesperaNight)).toBe(0);
  });

  it("BOTH copies use the same ruler — the 92-hour divergence does not return", () => {
    for (const file of [
      "app/app/lgpd/requests/[id]/SlaTimeline.tsx",
      "app/admin/(protected)/lgpd/requests/[id]/_client.tsx",
    ]) {
      const source = codeWithoutComment(file);
      expect(source, `${file} deixou de usar diasAtePrazo`).toContain("daysUntilDeadline(");
      expect(source, `${file} deixou de usar progressoDoPrazo`).toContain("deadlineProgress(");
      expect(
        /differenceInDays\(\s*due/.test(source) || /msUntilDue/.test(source),
        `${file} voltou a medir o prazo a partir de due_at em vez do helper`,
      ).toBe(false);
    }
  });

  it("the last milestone gives the deadline as passed along with the seal — and not since 9pm the day before", () => {


    const before = new Date("2026-10-05T12:00:00.000Z");
    const after = new Date("2026-10-06T01:00:00.000Z");
    const vespera = new Date("2026-10-05T01:00:00.000Z");

    expect(new Date(deadline).getTime() < vespera.getTime()).toBe(true);
    expect(daysOverdue(deadline, vespera)).toBe(0);
    expect(daysOverdue(deadline, before)).toBe(0);
    expect(daysOverdue(deadline, after)).toBe(1);
    expect(new Date(deadline).getTime() < after.getTime()).toBe(true);
  });
});

describe("the panel's 5-day window counts until the END of the deadline day", () => {
  const now = new Date("2026-10-03T12:00:00.000Z");

  it("corteDaJanela goes back a day, and it's exactly the difference at the end of the day", () => {


    const ingNuo = new Date(now.getTime() + 5 * DAY_MS);
    const cut = windowCutoff(now, 5);
    const distanciaDoDay =
      deadlineEnd(stored("2026-10-05"))!.getTime() - stored("2026-10-05").getTime();
    expect(ingNuo.getTime() - cut.getTime()).toBe(distanciaDoDay);
    expect(distanciaDoDay).toBe(DAY_MS);
  });

  it("those who expire in 5 and a half days DO NOT enter the 5 day window", () => {


    const dayDeadline = stored("2026-10-08");
    const expiresInHours = (deadlineEnd(dayDeadline)!.getTime() - now.getTime()) / 3_600_000;
    expect(expiresInHours).toBeGreaterThan(120);

    expect(dayDeadline.getTime() < now.getTime() + 5 * DAY_MS).toBe(true);

    expect(dayDeadline.getTime() <= windowCutoff(now, 5).getTime()).toBe(false);
  });

  it("whoever expires in 4 and a half days ENTER — the window has not shrunk", () => {

    const dayDeadline = stored("2026-10-07");
    const expiresInHours = (deadlineEnd(dayDeadline)!.getTime() - now.getTime()) / 3_600_000;
    expect(expiresInHours).toBeLessThanOrEqual(120);
    expect(dayDeadline.getTime() <= windowCutoff(now, 5).getTime()).toBe(true);
  });

  it("the 0 day window only counts those who have already expired (the cutoff is now minus the day saved)", () => {
    expect(windowCutoff(now, 0).getTime()).toBe(now.getTime() - DAY_MS);
  });
});

describe("the 'expired' alert on the panel turns along with the seal", () => {
  const received = "2026-09-14T12:00:00.000Z";
  const deadline = computeDueAt(new Date(received), 15);
  const deadlineIso = deadline.toISOString();
  const t = (text: string) => text;


  const expiredOld = (now: Date) => deadline.getTime() < now.getTime();
  const expiredNew = (now: Date) => daysOverdue(deadlineIso, now) > 0;

  it("does not say 'due' the day before the deadline", () => {
    const vespera = new Date("2026-10-05T01:00:00.000Z");
    expect(inArePaulo(vespera)).toBe("2026-10-04");
    expect(expiredOld(vespera)).toBe(true);
    expect(expiredNew(vespera)).toBe(false);
  });

  it("the divergence is the entire day of the deadline, minute by minute", () => {
    let first: Date | null = null;
    let last: Date | null = null;
    const ofValue = new Date(deadline.getTime() - 3 * DAY_MS).getTime();
    const until = new Date(deadline.getTime() + 3 * DAY_MS).getTime();
    for (let ms = ofValue; ms <= until; ms += 60_000) {
      const instant = new Date(ms);
      if (expiredOld(instant) && !expiredNew(instant)) {
        if (!first) first = instant;
        last = instant;
      }
    }
    expect(inArePauloWithHour(first!)).toBe("2026-10-04 21:01");
    expect(inArePauloWithHour(last!)).toBe("2026-10-05 20:59");
  });

  it("the three surfaces turn at the same instant", () => {
    const end = deadlineEnd(deadline)!;
    expect(expiredNew(end)).toBe(true);
    expect(daysOverdue(deadlineIso, end)).toBe(1);
    expect(computeRiskLevel(deadlineIso, received, end)).toBe("expired");
    expect(computeSlaBucket(deadlineIso, received, end)).toBe("overdue");
    expect(distanceToDeadline(deadlineIso, t, end).label).toBe("overdue today");
  });

  it("the route filters `due_at` only by the window cut, and does not read its instant", () => {
    const source = codeWithoutComment("app/api/v1/admin/dashboard/kpis/route.ts");
    const filters = source.match(/\.(?:lt|lte|gt|gte|eq)\(\s*"due_at"[^)]*\)/g) ?? [];
    expect(filters).toEqual(['.lte("due_at", corteDeRisco)', '.lte("due_at", corteDeRisco)']);
    expect(source).toMatch(/const corteDeRisco = windowCutoff\(/);
    expect(source).not.toMatch(/(?:Date\.parse|new Date)\(\s*row\.due_at/);
  });

  it("the alert text carries the saved DIA, not the process zone", () => {
    expect(deadlineInBrazil(deadlineIso)).toBe("05/10/2026");
    const dependentTimezone = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(deadline);
    expect(dependentTimezone).toBe("04/10/2026");
  });
});


const AREAS = [
  "lib/lgpd",
  "lib/mcp/tools",
  "hooks",
  "app/api/v1/lgpd",
  "app/app/lgpd",
  "app/admin/(protected)/lgpd",
  "app/api/v1/admin",
  "app/api/v1/cron",
  "app/api/v1/webhooks",
  "components/admin",



];

function filesOfArea(root: string): string[] {
  const out: string[] = [];
  const visitar = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        visitar(path);
      } else if (/\.tsx?$/.test(entry.name)) {
        out.push(relative(root, path).replaceAll(sep, "/"));
      }
    }
  };
  for (const area of AREAS) {
    const dir = join(root, area);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    visitar(dir);
  }
  return out;
}

function readsDueAt(file: string): string[] {
  return readFileSync(join(ROOT, file), "utf8")
    .split(/\r?\n/)
    .map((row, i) => ({ linha: i + 1, texto: row }))




    .filter((l) => /\bdue_at\b/.test(l.texto))
    .map((l) => `${l.linha}: ${l.texto.trim()}`);
}

function codeWithoutComment(file: string): string {
  return readFileSync(join(ROOT, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

const READ_BY_HELPER: readonly string[] = [
  "lib/lgpd/sla.ts",
  "lib/lgpd/sla-alarm.ts",
  "lib/lgpd/balde-de-sla.ts",
  "lib/lgpd/contagem-do-prazo.ts",
  "lib/lgpd/repository.ts",
  "app/api/v1/lgpd/requests/[id]/art12/route.ts",
  "app/api/v1/lgpd/requests/route.ts",
  "app/api/v1/admin/lgpd/requests/route.ts",
  "components/admin/lgpd/LgpdRequestsTable.tsx",
  "app/app/lgpd/requests/[id]/_client.tsx",
  "app/app/lgpd/requests/RequestsTable.tsx",
  "app/app/lgpd/requests/[id]/SlaTimeline.tsx",
  "app/admin/(protected)/lgpd/requests/[id]/_client.tsx",
  "app/api/v1/admin/dashboard/kpis/route.ts",
];

const FORWARDS_VALUE: readonly string[] = [
  "lib/lgpd/types.ts",
  "lib/database.types.ts",
  "lib/mcp/tools/privacidade.ts",
  "app/api/v1/lgpd/requests/[id]/route.ts",
  "app/api/v1/lgpd/requests/[id]/approve/route.ts",
  "app/api/v1/webhooks/nuvemshop/customer-redact/route.ts",
  "app/api/v1/webhooks/nuvemshop/store-redact/route.ts",
  "app/api/v1/webhooks/nuvemshop/customer-data-request/route.ts",
  "hooks/useLgpdRequests.ts",
  "hooks/useAdminLGPDRequests.ts",
  "app/api/v1/admin/lgpd/requests/[id]/route.ts",
  "app/api/v1/cron/lgpd-sla-watcher/route.ts",
];

const DEBT_FROZEN: ReadonlyArray<{ arquivo: string; motivo: string }> = [];

const MODULES_THAT_READ_DAY = [
  "@/lib/lgpd/sla",
  "@/lib/lgpd/balde-de-sla",
  "@/lib/lgpd/contagem-do-prazo",
  "./sla",
  "./balde-de-sla",
  "./contagem-do-prazo",
];

function mattersReaderOfDay(source: string): boolean {
  return MODULES_THAT_READ_DAY.some((module) =>
    new RegExp(`from\\s+"${module.replace(/[./]/g, "\\$&")}"`).test(source),
  );
}

describe("no consumer of due_at is born outside the list", () => {
  const known = new Set([
    ...READ_BY_HELPER,
    ...FORWARDS_VALUE,
    ...DEBT_FROZEN.map((d) => d.arquivo),
  ]);

  const uncovered = filesOfArea(ROOT)
    .filter((f) => !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"))
    .filter((f) => readsDueAt(f).length > 0)
    .filter((f) => !known.has(f));

  it("the scan finds the consumers that the list declares (the list is not decorative)", () => {


    for (const file of DEBT_FROZEN) {
      expect(file.motivo.trim().length).toBeGreaterThan(0);
      expect(readFileSync(join(ROOT, file.arquivo), "utf8")).toContain("due_at");
    }
    for (const file of [...READ_BY_HELPER, ...FORWARDS_VALUE]) {
      expect(readFileSync(join(ROOT, file), "utf8")).toContain("due_at");
    }
  });

  it("every AREAS root exists — the scan cannot look at a folder that does not exist", () => {
    const rootNonexistent = AREAS.filter((area) => {
      try {
        return !statSync(join(ROOT, area)).isDirectory();
      } catch {
        return true;
      }
    });
    expect(rootNonexistent).toEqual([]);
  });

  it("a file is in ONE list — all three are partitions, not layers", () => {
    const owners = new Map<string, string[]>();
    const record = (file: string, list: string) => {
      owners.set(file, [...(owners.get(file) ?? []), list]);
    };
    for (const a of READ_BY_HELPER) record(a, "LEEM_PELO_HELPER");
    for (const a of FORWARDS_VALUE) record(a, "REPASSA_O_VALOR");
    for (const { arquivo: file } of DEBT_FROZEN) record(file, "DIVIDA_CONGELADA");
    const duplicates = [...owners.entries()]
      .filter(([, lists]) => lists.length > 1)
      .map(([file, lists]) => `${file} → ${lists.join(" + ")}`);
    expect(duplicates).toEqual([]);
  });

  it("every file that reads due_at is in the list, with reason written when it is due", () => {
    expect(uncovered.map((f) => `${f} → ${readsDueAt(f).join(" | ")}`)).toEqual([]);
  });

  it("whoever enters LEEM_PELO_HELPER IMPORTS a real day reader (gate tooth)", () => {
    for (const file of READ_BY_HELPER) {
      if (file === "lib/lgpd/sla.ts") continue;
      const source = readFileSync(join(ROOT, file), "utf8");
      expect(
        mattersReaderOfDay(source),
        `${file} entrou na lista de quem lê pelo helper e não importa nenhum leitor de dia: ` +
          "ou ele lê o dia civil por outro caminho (declare por que), ou a lista mentiu.",
      ).toBe(true);
    }
  });

  it("no fixed consumer returns to format or compare due_at in ms (sabotage)", () => {
    const armadilhas: Array<[string, RegExp, string]> = [
      [
        "lib/lgpd/sla-alarm.ts",
        /Math\.round\(\s*\(?[\s\S]{0,80}due[\s\S]{0,80}\/\s*86_400_000/,
        "a contagem de atraso voltou a ser aritmética de milissegundos — um dia do prazo passa a contar como atraso a partir do meio-dia.",
      ],
      [
        "lib/lgpd/sla-alarm.ts",
        /toLocaleString\([\s\S]{0,200}timeZone/,
        "o prazo voltou a ser formatado com fuso — para quem lê a oeste de UTC volta a sair o dia anterior.",
      ],
      [
        "lib/lgpd/balde-de-sla.ts",
        /Math\.round\(\s*\(?[\s\S]{0,80}due[\s\S]{0,80}\/\s*86_400_000/,
        "o balde voltou a comparar instantes — 'Vencido' acende 26 horas antes do prazo.",
      ],
      [
        "lib/lgpd/balde-de-sla.ts",
        /msUntilDue/,
        "o selo da plataforma voltou a medir a distância até a MEIA-NOITE UTC do dia do prazo, e não até o fim desse dia — é o que fazia 'expired' cair na véspera.",
      ],
      [
        "lib/lgpd/contagem-do-prazo.ts",
        /differenceInHours|new Date\(dueAt\)\.getTime\(\)/,
        "a coluna 'Vence em' voltou a contar até a meia-noite UTC do dia, e não até o fim dele — '12h em atraso' às 9h do dia do prazo.",
      ],
      [
        "lib/lgpd/contagem-do-prazo.ts",
        /if\s*\(\s*(?:inteiras|horas)\s*<\s*0\s*\)/,
        "a frase 'em atraso' voltou a ser governada pela contagem truncada (`inteiras < 0`) em vez do predicado do selo — o `Math.trunc` leva (-1h, 0] a zero, e é o que fazia a última hora do dia do prazo dizer '0h restantes' ao lado de 'Vencido'.",
      ],
      [
        "app/app/lgpd/requests/[id]/_client.tsx",
        /new Date\(\s*request\.due_at\s*\)/,
        "a linha 'Vence em' da tela de detalhe voltou a construir um INSTANTE a partir de `request.due_at` — para quem lê a oeste de UTC volta a sair o dia anterior. Use `prazoEmBr`.",
      ],
      [
        "app/admin/(protected)/lgpd/requests/[id]/_client.tsx",
        /new Date\(\s*request\.due_at\s*\)/,
        "a linha 'Vence em' da tela de detalhe de admin voltou a construir um INSTANTE a partir de `request.due_at` — o dia anterior para quem lê a oeste de UTC. Use `prazoEmBr`.",
      ],
      [
        "app/app/lgpd/requests/[id]/SlaTimeline.tsx",
        /differenceInDays\(\s*due|new Date\(\s*due_at\s*\)/,
        "a linha do tempo da organização voltou a medir o prazo a partir de `due_at` em vez de `diasAtePrazo`/`fimDoPrazo` — a contagem em dias e a barra voltam a errar por um dia.",
      ],
      [
        "app/admin/(protected)/lgpd/requests/[id]/_client.tsx",
        /msUntilDue|new Date\(\s*due_at\s*\)/,
        "a linha do tempo da administração voltou a medir o prazo a partir de `due_at` em vez de `diasAtePrazo`/`fimDoPrazo` — a contagem em dias e a barra voltam a errar por um dia.",
      ],
      [
        "app/api/v1/admin/dashboard/kpis/route.ts",
        /new Date\(\s*row\.due_at\s*\)\.getTime\(\)\s*</,
        "a virada de 'vencida' do painel voltou a comparar o INSTANTE de `due_at` com agora — ela anuncia atraso a partir das 21h da véspera. Use `diasDeAtraso`.",
      ],
      [
        "app/api/v1/admin/dashboard/kpis/route.ts",
        /toLocaleDateString\(/,
        "a data do alerta voltou a ser formatada no fuso do PROCESSO: um servidor em UTC e uma máquina em São Paulo imprimem dias diferentes para o mesmo `due_at`. Use `prazoEmBr`.",
      ],
    ];
    for (const [file, pattern, why] of armadilhas) {
      const source = codeWithoutComment(file);
      expect(pattern.test(source), `${file}: ${why}`).toBe(false);
    }
  });
});
