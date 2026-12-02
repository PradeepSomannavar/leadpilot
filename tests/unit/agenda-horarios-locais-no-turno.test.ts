import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";

import { renderCompromissos } from "@/lib/agent-engine/agent/compromissos-do-contato";
import { agendaNoFechamento } from "@/lib/agent-engine/agent/abertura/agenda-no-fechamento";

const reserve = {
  id: "reserva-1",
  title: "Consultation",
  starts_at: new Date("2030-07-03T17:00:00Z"),
  ends_at: new Date("2030-07-03T17:30:00Z"),
  time_zone: "America/Sao_Paulo",
  status: "confirmed",
};
const tools = (name: string): ModelMessage[] => [
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "1",
        toolName: name,
        output: { type: "json", value: { remarcado: true } },
      },
    ],
  },
];

describe("the reserve reaches the AI in the spindle itself", () => {
  it.each([
    ["America/Sao_Paulo", "14:00", "2030-07-03T14:00:00-03:00"],
    ["Europe/Lisbon", "18:00", "2030-07-03T18:00:00+01:00"],
    ["Asia/Kolkata", "22:30", "2030-07-03T22:30:00+05:30"],
    ["UTC", "17:00", "2030-07-03T17:00:00+00:00"],
    ["Pacific/Auckland", "05:00", "2030-07-04T05:00:00+12:00"],
  ])("%s preserves the instant and presents %s local", (time_zone, hour, iso) => {
    const text = renderCompromissos([{ ...reserve, time_zone }]);
    expect(text).toContain(`às ${hour}`);
    expect(text).toContain(iso);
    expect(new Date(iso).getTime()).toBe(reserve.starts_at.getTime());
    expect(text).not.toContain("GMT+0000");
  });

  it("does not convert back a string that already has a local offset", () => {
    expect(
      renderCompromissos([
        {
          ...reserve,
          starts_at: "2030-07-03T14:00:00-03:00",
          ends_at: "2030-07-03T14:30:00-03:00",
        },
      ]),
    ).toBe(renderCompromissos([reserve]));
  });

  it("Daylight saving time depends on the booking date and zone", () => {
    const inverno = renderCompromissos([
      {
        ...reserve,
        starts_at: "2030-01-03T17:00:00Z",
        ends_at: null,
        time_zone: "Europe/Lisbon",
      },
    ]);
    expect(inverno).toContain("às 17:00");
    expect(inverno).toContain("2030-01-03T17:00:00+00:00");
  });
});

describe("closure reads state after actions", () => {
  const build = (
    rows: unknown[],
    messages = tools("crm_reschedule_appointment"),
    opening = "às 17:30",
  ) => {
    const calls: unknown[][] = [];
    return {
      chamadas: calls,
      executar: () =>
        agendaNoFechamento({
          db: {
            query: async (...args: unknown[]) => {
              calls.push(args);
              return { rows };
            },
          } as never,
          organizationId: "org-A",
          contactId: "contato-A",
          agora: new Date("2030-07-01T12:00:00Z"),
          blocoDaAbertura: opening,
          mensagens: messages,
        }),
    };
  };

  it("rescheduling to 5pm replaces the 5:30pm opening reference", async () => {
    const m = build([{ ...reserve, starts_at: "2030-07-03T20:00:00Z", ends_at: null }]);
    const text = await m.executar();
    expect(text).toContain("às 17:00");
    expect(text).not.toContain("17:30");
    expect(m.chamadas[0]?.[1]).toEqual(["org-A", "contato-A", "2030-07-01T12:00:00.000Z", 6]);
  });

  it.each(["crm_book_appointment", "crm_find_and_book_appointment"])(
    "creation via %s appears even with empty opening",
    async (name) => {
      expect(await build([reserve], tools(name), "").executar()).toContain("às 14:00");
    },
  );

  it("cancellation removes the active reference, without inferring a free vacancy", async () => {
    const text = await build([], tools("crm_cancel_appointment")).executar();
    expect(text).toContain("No active future appointment was found for this contact.");
    expect(text).toContain("This doesn't tell you free times or erase past appointments.");
    expect(text).not.toContain("às 17:30");
  });

  it("a refused appointment does not prove a reservation: the current reading remains empty", async () => {
    expect(await build([], tools("crm_book_appointment"), "").executar()).toContain(
      "No active future appointment was found for this contact.",
    );
  });

  it("shift without agenda does not add consultation or text", async () => {
    const m = build([], tools("crm_search_products"), "");
    expect(await m.executar()).toBe("");
    expect(m.chamadas).toEqual([]);
  });

  it("read error is not converted into no reservation", async () => {
    await expect(
      agendaNoFechamento({
        db: {
          query: async () => {
            throw new Error("banco indisponível");
          },
        } as never,
        organizationId: "org-A",
        contactId: "contato-A",
        agora: new Date(),
        blocoDaAbertura: "reserva",
        mensagens: [],
      }),
    ).rejects.toThrow("banco indisponível");
  });
});
