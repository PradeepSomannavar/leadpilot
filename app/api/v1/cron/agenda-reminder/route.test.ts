import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_WACALLS,
  DEFAULT_CHANNEL_PROVIDER,
  MESSAGE_PROVIDERS,
} from "@/lib/channels/capabilities";
import { channelAcceptsFreeTextNow } from "@/lib/channels/janela";

import { decideReminderSender } from "@/lib/calendar/remetente-do-lembrete";
import { pendingReminderOffsets, isDue, buildReminder } from "./route";

const MIN = 60_000;

describe("isDue", () => {
  const now = new Date("2026-08-31T12:00:00Z");

  it("does not notify too early", () => {
    // appointment in 3h, 60 min of lead time: not yet.
    const startsAt = new Date(now.getTime() + 180 * MIN);
    expect(isDue(now, startsAt, 60)).toBe(false);
  });

  it("notifies when the lead time is reached", () => {
    const startsAt = new Date(now.getTime() + 59 * MIN);
    expect(isDue(now, startsAt, 60)).toBe(true);
  });

  it("notifies at the exact boundary instant", () => {
    const startsAt = new Date(now.getTime() + 60 * MIN);
    expect(isDue(now, startsAt, 60)).toBe(true);
  });

  it("does NOT notify an appointment that already started", () => {
    // Reminding at 15h about a 14h pickup isn't a reminder, it's noise.
    const startsAt = new Date(now.getTime() - 1 * MIN);
    expect(isDue(now, startsAt, 1440)).toBe(false);
  });

  it("does NOT notify an appointment that starts exactly now", () => {
    expect(isDue(now, new Date(now.getTime()), 1440)).toBe(false);
  });

  it("a long lead time does not bring forward what is still far away", () => {
    // 30 days of lead time (the column cap) with the appointment in 31 days.
    const startsAt = new Date(now.getTime() + 31 * 24 * 60 * MIN);
    expect(isDue(now, startsAt, 43_200)).toBe(false);
  });
});

describe("montarLembrete", () => {
  const when = new Date("2026-08-31T12:45:00Z"); // 09:45 in São Paulo

  it("says what, when and where", () => {
    const text = buildReminder({
      nomeDoContato: "Rose",
      titulo: "Retirada de manipulado — Poços de Caldas",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: "R. Ceará, 300 — Centro",
    });

    expect(text).toContain("Rose");
    expect(text).toContain("Retirada de manipulado — Poços de Caldas");
    expect(text).toContain("09:45");
    expect(text).toContain("R. Ceará, 300 — Centro");
  });

  it("respects the organization's timezone", () => {
    const inManaus = buildReminder({
      nomeDoContato: null,
      titulo: "Retirada",
      quando: when,
      timezone: "America/Manaus", // one hour behind São Paulo
      local: null,
    });
    expect(inManaus).toContain("08:45");
    expect(inManaus).not.toContain("09:45");
  });

  it("without a name, greets without inventing one", () => {
    const text = buildReminder({
      nomeDoContato: null,
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(text.startsWith("Hi!")).toBe(true);
    expect(text).not.toContain("null");
    expect(text).not.toContain("undefined");
  });

  it("without an address, does not promise one", () => {
    const text = buildReminder({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(text).not.toContain("Address");
  });

  it("a custom template interpolates name, day and hour, and leaves an unknown key in the text", () => {
    const text = buildReminder({
      nomeDoContato: "Ian Couto",
      titulo: "Support",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: "Sala 2",
      molde: "Oi {{primeiro_nome}}! {{titulo}} {{dia}} às {{hora}} em {{endereco}}. {{foo}}",
      tipoNome: "Consultation",
    });
    expect(text).toBe("Oi Ian! Atendimento segunda-feira, 31/08 às 09:45 em Sala 2. {{foo}}");
  });

  it("a blank template falls back to the default sentence", () => {
    const withTemplate = buildReminder({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
      molde: "   ",
    });
    const withoutTemplate = buildReminder({
      nomeDoContato: "Ana",
      titulo: "Retirada",
      quando: when,
      timezone: "America/Sao_Paulo",
      local: null,
    });
    expect(withTemplate).toBe(withoutTemplate);
  });
});

describe("montarLembrete — the meeting link (Google Meet)", () => {
  const when = new Date("2026-11-10T17:00:00Z"); // 14:00 in São Paulo
  const MEET = "https://meet.google.com/abc-defg-hij";
  const base = { nomeDoContato: "Maria", titulo: "Sales meeting", quando: when, timezone: "America/Sao_Paulo", local: null };

  it("a ready link goes into the default sentence", () => {
    const text = buildReminder({ ...base, linkDaReuniao: { estado: "pronto", url: MEET } });
    expect(text).toContain("14:00");
    expect(text).toContain(`Link da reunião: ${MEET}`);
  });

  it("pending link: invents no URL and says it arrives through the conversation", () => {
    const text = buildReminder({ ...base, linkDaReuniao: { estado: "pendente", url: null } });
    expect(text).not.toContain("https://");
    expect(text).toContain("The meeting link arrives here as soon as it's ready.");
  });

  it("a template with {{link}} uses the link in place, without repeating it", () => {
    const text = buildReminder({
      ...base,
      molde: "Oi {{primeiro_nome}}! Nossa reunião é {{quando}}: {{link}}",
      linkDaReuniao: { estado: "pronto", url: MEET },
    });
    expect(text).toBe(`Oi Maria! Nossa reunião é terça-feira, 10/11 às 14:00: ${MEET}`);
  });

  it("a template WITHOUT {{link}} gets the link at the end — an online meeting never goes out without a way in", () => {
    const text = buildReminder({
      ...base,
      molde: "Oi {{primeiro_nome}}! Até {{hora}}.",
      linkDaReuniao: { estado: "pronto", url: MEET },
    });
    expect(text).toBe(`Oi Maria! Até 14:00.\nLink da reunião: ${MEET}`);
  });

  it("an in-person meeting stays the same: no link line", () => {
    const withLink = buildReminder({ ...base, linkDaReuniao: { estado: "nao_e_meet", url: null } });
    expect(withLink).toBe(buildReminder(base));
  });
});

describe("isolation between organizations (structural)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("resolves the contact INSIDE the appointment's organization", () => {
    const contactLookup = source.slice(source.indexOf('.from("contacts")'));
    expect(source).toContain('.from("contacts")');
    expect(contactLookup.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("resolves the channel INSIDE the appointment's organization", () => {
    const senderSource = readFileSync(join(__dirname, "../../../../../lib/calendar/remetente-do-lembrete.ts"), "utf8");
    const channelLookup = senderSource.slice(senderSource.indexOf('.from("channel_sessions")'));
    expect(senderSource).toContain('.from("channel_sessions")');
    expect(channelLookup.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("stamps the appointment INSIDE its organization", () => {
    const stampSource = source.slice(source.indexOf("reminder_sent_at: new Date()"));
    expect(stampSource.slice(0, 400)).toContain('.eq("organization_id", org)');
  });

  it("the organization comes from the appointment row, never from a parameter", () => {
    expect(source).toContain("const org = linha.organization_id");
    // control: if anyone swaps it for a query-string read, this fails.
    expect(source).not.toContain("searchParams.get(\"organization_id\")");
  });
});

describe("degrausPendentes — the reminder with more than one step", () => {
  const startsAt = new Date("2026-09-20T14:00:00.000Z");
  const base = { comeca: startsAt, principal: 1440, extras: [180], jaEnviados: null as number[] | null };

  it("two days before it owes nothing — not even the earliest step is due", () => {
    expect(pendingReminderOffsets({ ...base, agora: new Date("2026-09-18T14:00:00.000Z") })).toEqual([]);
  });

  it("one day before it owes only the one-day step", () => {
    expect(pendingReminderOffsets({ ...base, agora: new Date("2026-09-19T15:00:00.000Z") })).toEqual([1440]);
  });

  it("three hours before, with the one-day already sent, it owes the three-hour one", () => {
    expect(
      pendingReminderOffsets({ ...base, agora: new Date("2026-09-20T11:30:00.000Z"), jaEnviados: [1440] }),
    ).toEqual([180]);
  });

  it("with both already sent it owes nothing — that is what prevents the repeated message", () => {
    expect(
      pendingReminderOffsets({ ...base, agora: new Date("2026-09-20T13:00:00.000Z"), jaEnviados: [1440, 180] }),
    ).toEqual([]);
  });

  it("stopped cron: two overdue steps go out TOGETHER, becoming a single message", () => {
    // Whoever calls it sends one text and stamps both. If this function returned one
    // per run, the person would get the same notice twice in a row.
    expect(pendingReminderOffsets({ ...base, agora: new Date("2026-09-20T13:00:00.000Z") })).toEqual([1440, 180]);
  });

  it("after it starts it owes nothing — a late reminder is not a reminder", () => {
    expect(pendingReminderOffsets({ ...base, agora: new Date("2026-09-20T14:00:00.000Z") })).toEqual([]);
  });

  it("without extras it behaves exactly as before", () => {
    const primaryOnly = { ...base, extras: null };
    expect(pendingReminderOffsets({ ...primaryOnly, agora: new Date("2026-09-19T15:00:00.000Z") })).toEqual([1440]);
    expect(pendingReminderOffsets({ ...primaryOnly, agora: new Date("2026-09-19T15:00:00.000Z"), jaEnviados: [1440] })).toEqual([]);
  });

  it("an extra equal to the main one does not duplicate the notice", () => {
    expect(
      pendingReminderOffsets({ ...base, extras: [1440], agora: new Date("2026-09-19T15:00:00.000Z") }),
    ).toEqual([1440]);
  });
});

describe("the cron canNOT filter by reminder_sent_at", () => {
  it("the old filter did not come back — with it the second step would never go out", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8").replace(/--[^\n]*|\/\/[^\n]*/g, "");
    expect(source).not.toMatch(/\.is\(\s*["']reminder_sent_at["']/);
    expect(source).toMatch(/reminder_sent_offsets_minutes/);
  });

  it("reads the text PER step — otherwise the extra goes out with the main one's sentence", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8");
    expect(source).toMatch(/reminder_bodies/);
    expect(source).toMatch(/reminderStepTemplate/);
  });
});

describe("the route reads the rescheduling ruler (#2230)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("selects starts_at_marked_at — without the column in the query there is no way to know the date changed", () => {
    const query = source.slice(source.indexOf(".select("), source.indexOf('.eq("status"'));
    expect(query).toContain("starts_at_marked_at");
  });

  it("passes both instants to degrausPendentes and lets the function decide", () => {
    expect(source).toContain("remarcadoEm: linha.starts_at_marked_at");
    expect(source).toContain("criadoEm: linha.created_at");
    // The precedence lives in the function, not in the route: `remarcadoEm` knows about
    // the move and `criadoEm` is the fallback for a row never rescheduled.
    expect(source).toContain("input.remarcadoEm ?? input.criadoEm");
  });
});

describe("the route passes the instant of the last stamp (#2243)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("selects reminder_sent_at — the list says WHICH steps went out, but not WHEN", () => {
    const query = source.slice(source.indexOf(".select("), source.indexOf('.eq("status"'));
    expect(query).toContain("reminder_sent_at");
  });

  it("passes enviadoEm and leaves the cleanup in the rule, not the route", () => {
    expect(source).toContain("enviadoEm: linha.reminder_sent_at");
    expect(source).toContain("input.enviadoEm");
    expect(source).not.toMatch(/\.is\(\s*["']reminder_sent_at["']/);
  });
});

describe("degrausPendentes — the day-before does not go out on the day the meeting was booked", () => {
  // Tomorrow 14h in São Paulo (17h UTC); 1-day and 1-hour notices.
  const startsAt = new Date("2026-10-06T17:00:00.000Z");
  const base = { comeca: startsAt, principal: 1440, extras: [60], jaEnviados: null as number[] | null, timezone: "America/Sao_Paulo" };

  it("booked today at 9h for tomorrow at 14h: today's 14h day-before does not go out", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(pendingReminderOffsets({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([]);
  });

  it("the 1-hour notice still goes out tomorrow", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(pendingReminderOffsets({ ...base, criadoEm: createdAt, agora: new Date("2026-10-06T16:00:00.000Z") })).toEqual([60]);
  });

  it("booked yesterday for tomorrow: the day-before goes out normally today", () => {
    const createdAt = new Date("2026-10-04T12:00:00.000Z");
    expect(pendingReminderOffsets({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });

  it("the day is the organization's timezone's, not UTC's", () => {
    // 22h in SP is already the next day in UTC; for SP the eve (day 5, 14h) is the same day.
    const createdAt = new Date("2026-10-05T01:00:00.000Z"); // day 4, 22h in SP
    expect(pendingReminderOffsets({ ...base, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });

  it("a short notice on the booking day is unaffected", () => {
    // Booked today at 10h for today at 18h: the 17h notice goes out.
    const todayAt18 = new Date("2026-10-05T21:00:00.000Z");
    expect(
      pendingReminderOffsets({ ...base, comeca: todayAt18, criadoEm: new Date("2026-10-05T13:00:00.000Z"), agora: new Date("2026-10-05T20:00:00.000Z") }),
    ).toEqual([60]);
  });

  it("without a timezone the guard stays out of the way", () => {
    const createdAt = new Date("2026-10-05T12:00:00.000Z");
    expect(pendingReminderOffsets({ ...base, timezone: null, criadoEm: createdAt, agora: new Date("2026-10-05T17:00:00.000Z") })).toEqual([1440]);
  });
});

describe("vesperaNoDiaDaMarcacao — an unreadable timezone does not break the run", () => {
  it("an invalid timezone returns false instead of throwing (the cron covers every organization)", async () => {
    const { isAdvanceReminderOnBookingDay: isEveOnBookingDay } = await import("./route");
    const bookedAt = new Date("2026-10-05T12:00:00Z");
    const startsAt = new Date("2026-10-06T17:00:00Z");
    expect(() => isEveOnBookingDay(startsAt, 1440, bookedAt, "Brasilia")).not.toThrow();
    expect(isEveOnBookingDay(startsAt, 1440, bookedAt, "Brasilia")).toBe(false);
  });
});

describe("escolherCanalDoLembrete — outside the 24 h window it does not become \"sent\" (#2595)", () => {
  const now = new Date("2026-10-05T12:00:00Z");
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * MIN).toISOString();
  const anHourAgo = new Date(now.getTime() - 60 * MIN).toISOString();
  const social = { status: "WORKING", archived_at: null, id: "canal-social", provider: CHANNEL_PROVIDER_SOCIAL, lastInboundAt: threeDaysAgo };
  const freeChannel = { status: "WORKING", archived_at: null, id: "canal-livre", provider: DEFAULT_CHANNEL_PROVIDER, lastInboundAt: null };

  it("(a) a hetero-restricted channel outside the window: NOT chosen — the step stays pending", () => {
    const choice = decideReminderSender([social], null, now);
    expect(choice.canal).toBeNull();
    expect(choice.motivo).toBe("canal_fora_da_janela_24h");
  });

  it("(a2) a customer who NEVER wrote on this channel is also outside the window", () => {
    const choice = decideReminderSender([{ ...social, lastInboundAt: null }], null, now);
    expect(choice.canal).toBeNull();
    expect(choice.motivo).toBe("canal_fora_da_janela_24h");
  });

  it("(b) the SAME channel with the customer inside the window: sends normally", () => {
    const choice = decideReminderSender([{ ...social, lastInboundAt: anHourAgo }], null, now);
    expect(choice.canal?.id).toBe("canal-social");
    expect(choice.motivo).toBeNull();
  });

  it("(c) a channel that may send free text (freeformOutsideWindow: true) goes on as today, with no inbound recorded", () => {
    const choice = decideReminderSender([freeChannel], null, now);
    expect(choice.canal?.id).toBe("canal-livre");
    expect(choice.motivo).toBeNull();
  });

  it("(d) with no candidate at all the reason is sem_canal — the skip is never silent", () => {
    const choice = decideReminderSender([], null, now);
    expect(choice.canal).toBeNull();
    expect(choice.motivo).toBe("sem_canal");
  });

  it("the SOCIAL one outside the window yields to the NEXT WORKING channel that can", () => {
    const choice = decideReminderSender([social, freeChannel], null, now);
    expect(choice.canal?.id).toBe("canal-livre");
    expect(choice.motivo).toBeNull();
  });

  it("a provider the matrix does not know is not blocked by a rule that does not exist", () => {
    expect(channelAcceptsFreeTextNow(CHANNEL_PROVIDER_WACALLS, null, now)).toBe(true);
  });
});

describe("the route chooses the channel BEFORE the stamp and records the skip (#2595)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("the choice comes BEFORE reminder_sent_at — outside the window the step is not consumed", () => {
    const choiceIndex = source.indexOf("const escolha = await resolveReminderSender");
    const stampIndex = source.indexOf("reminder_sent_at: new Date()");
    expect(choiceIndex).toBeGreaterThan(-1);
    expect(stampIndex).toBeGreaterThan(-1);
    expect(choiceIndex).toBeLessThan(stampIndex);
  });

  it("the reason skip also comes BEFORE the stamp and uses the reason returned by the choice", () => {
    const skipAt = source.indexOf("pular(escolha.motivo)");
    const stampIndex = source.indexOf("reminder_sent_at: new Date()");
    expect(skipAt).toBeGreaterThan(-1);
    expect(skipAt).toBeLessThan(stampIndex);
    // And with `continue`: without it, the rest of the run would send anyway.
    expect(source.slice(skipAt, skipAt + 60)).toContain("continue");
  });

  it("records the skip reason in the cron's structured log — nothing vanishes silently", () => {
    expect(source).toContain('logger.warn("[agenda-reminder]');
    expect(source).toContain("motivo: escolha.motivo");
  });

  it("reads conversations.last_inbound_at INSIDE the organization — the window is arithmetic, not a guess", () => {
    const senderSource = readFileSync(join(__dirname, "../../../../../lib/calendar/remetente-do-lembrete.ts"), "utf8");
    const lookupSource = senderSource.slice(senderSource.indexOf('.select("channel_session_id, last_inbound_at")'));
    expect(lookupSource.slice(0, 700)).toContain("last_inbound_at");
    expect(lookupSource.slice(0, 700)).toContain('.eq("organization_id", org)');
    expect(lookupSource.slice(0, 700)).toContain('.eq("contact_id", compromisso.contact_id)');
  });

  it("chooses by capability, naming no provider (doctrine invariant 1)", () => {
    expect(readFileSync(join(__dirname, "../../../../../lib/calendar/remetente-do-lembrete.ts"), "utf8")).toContain("channelAcceptsFreeTextNow");
    for (const provider of MESSAGE_PROVIDERS) expect(source).not.toContain(`"${provider}"`);
  });
});
