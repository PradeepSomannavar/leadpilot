import { describe, expect, it } from "vitest";

import {
  MAX_APPOINTMENTS_IN_BLOCK,
  contactAppointments,
  renderAppointments,
} from "@/lib/agent-engine/agent/contact-appointments";
import { ritualBlocks } from "@/lib/agent-engine/agent/inbound-turn";

const ORG = "org-1";
const CONTACT = "contato-1";
const NOW = new Date("2026-09-03T12:00:00Z");


function db(rows: unknown[] = []) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  return {
    chamadas: calls,
    q: {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return { rows };
      },
    } as never,
  };
}

describe("consultation of commitments", () => {
  it("⭐ filter by contact_id — NOT by lead_id", async () => {
    const { q, chamadas: calls } = db();
    await contactAppointments(q, ORG, CONTACT, NOW);

    expect(calls[0]!.sql).toContain("contact_id");
    expect(calls[0]!.sql).not.toMatch(/\blead_id\b/);
    expect(calls[0]!.params[0]).toBe(ORG);
    expect(calls[0]!.params[1]).toBe(CONTACT);
  });

  it("⭐ isolates by organization — service role does not have RLS", async () => {
    const { q, chamadas: calls } = db();
    await contactAppointments(q, ORG, CONTACT, NOW);
    expect(calls[0]!.sql).toContain("organization_id = $1");
  });

  it("⭐ deletes canceled and past", async () => {
    const { q, chamadas: calls } = db();
    await contactAppointments(q, ORG, CONTACT, NOW);
    expect(calls[0]!.sql).toContain("status <> 'cancelled'");
    expect(calls[0]!.sql).toContain("ends_at >= $3");
  });

  it("reads the reservation location", async () => {
    const { q, chamadas: calls } = db();
    await contactAppointments(q, ORG, CONTACT, NOW);
    expect(calls[0]!.sql).toContain("location_kind, location_details");
  });

  it("asks for one more line than the ceiling — that's how you know you've truncated", async () => {
    const { q, chamadas: calls } = db();
    await contactAppointments(q, ORG, CONTACT, NOW);
    expect(calls[0]!.params[3]).toBe(MAX_APPOINTMENTS_IN_BLOCK + 1);
  });
});

describe("the block in text", () => {
  const row = (i: number) => ({
    id: `ag-${i}`,
    title: `Consulta ${i}`,
    starts_at: `2026-09-0${i}T14:00:00Z`,
    ends_at: `2026-09-0${i}T15:00:00Z`,
    status: "confirmed",
  });

  it("⭐ brings appointment time and title", () => {
    const t = renderAppointments([row(4)]);
    expect(t).toContain("2026-09-04T11:00:00-03:00");
    expect(t).toContain("Consulta 4");
  });

  it("⭐ shows the location that the pledge reviewer checks", () => {
    const t = renderAppointments([
      { ...row(4), location_kind: "in_person", location_details: "Unidade Centro" },
      { ...row(5), location_kind: "whatsapp" },
    ]);
    expect(t).toContain("Consulta 4 (confirmed) — In person · Unidade Centro");
    expect(t).toContain("Consulta 5 (confirmed) — WhatsApp");
  });

  it("without commitment, the block is EMPTY — it costs no tokens to say 'none'", () => {
    expect(renderAppointments([])).toBe("");
  });

  it("⭐ when it truncates, it SAYS it truncated", () => {


    const many = Array.from({ length: MAX_APPOINTMENTS_IN_BLOCK + 1 }, (_, i) => row(i + 1));
    const t = renderAppointments(many);

    expect(/DON'T say this is the complete list/i.test(t)).toBe(true);
    expect(t.split("\n").filter((l) => l.includes("Consulta")).length).toBe(
      MAX_APPOINTMENTS_IN_BLOCK,
    );
  });
});

describe("the block reaches the prompt", () => {
  const context = { contact: { name: "Client", email: null } } as never;

  it("⭐ the opening ritual carries the commitments", () => {
    const t = ritualBlocks(null, null, context, "sem notas", false, "- 2026-09-04T14:00:00Z — Consulta (confirmed)").join(
      "\n",
    );
    expect(t).toContain("2026-09-04T14:00:00Z");
    expect(t).toContain("## This contact's appointments already booked");
  });

  it("no commitments, no headers appear — the prompt doesn't get fat for nothing", () => {
    const t = ritualBlocks(null, null, context, "sem notas", false, "").join("\n");
    expect(t).not.toContain("## This contact's appointments already booked");
  });

  it("positive control: the usual blocks are still there", () => {
    const t = ritualBlocks(null, null, context, "sem notas", false, "").join("\n");
    expect(t).toContain("## Lead context (contact + latest messages — the author is the label, never the text)");
    expect(t).toContain("## Pipeline status");
  });
});
