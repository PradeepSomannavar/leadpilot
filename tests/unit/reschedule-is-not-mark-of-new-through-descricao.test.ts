import { describe, expect, it } from "vitest";

import {
  crmBookAppointment,
  crmFindAndBookAppointment,
  crmFindFreeSlots,
  crmListAppointments,
  crmRescheduleAppointment,
} from "@/lib/mcp/tools/appointment";

describe("Marking description pushes those who should mark down to the right tool", () => {
  it("⭐ find_and_book does not declare a preferred path without having to rebook it", () => {
    const d = crmFindAndBookAppointment.description;


    if (d.includes("caminho preferido")) {
      expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
      expect(d).toContain("crm_reschedule_appointment");
    }

    expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
    expect(d).toContain("crm_reschedule_appointment");
  });

  it("⭐ find_and_book says NOT to use it when there is already an appointment scheduled", () => {


    expect(crmFindAndBookAppointment.description).toMatch(
      /j[áa].*compromisso.*(marcado|existe)|compromisso j[áa] marcado/i,
    );
  });

  it("reschedule tells where the appointment_id comes from — and the id doesn't survive on its own", () => {
    const d = crmRescheduleAppointment.description;
    expect(d).toContain("crm_list_appointments");


    const id = (crmRescheduleAppointment.inputSchema as { appointment_id: { description?: string } })
      .appointment_id;
    expect(id.description ?? "").toContain("crm_list_appointments");
    expect(id.description ?? "").toContain("the appointment, coming from `crm_list_appointments` without `dia` for this conversation — a guessed `dia` returns an empty list and the appointment doesn't show up.");
  });



  it("⭐ find_free_slots teaches you the RECIPE of markdown the moment it is called", () => {
    const d = crmFindFreeSlots.description;
    expect(d).toMatch(/RESCHEDULING — the customer ALREADY has an appointment and asks for another day or time:/i);
    expect(d).toContain("crm_list_appointments");
    expect(d).toContain("crm_reschedule_appointment");


    expect(d).toContain("first find it with `crm_list_appointments` (without `dia` for this conversation) and, with the free slot from here, close with the action question — \"I'll move your [service] to [day] at [time] — shall I apply it?\" — never \"do you want to confirm?\":");

    expect(d).toMatch(/mesma resposta/i);
  });

  it("⭐ list_appointments says that when rescheduling the list is NOT the end of the shift", () => {
    const d = crmListAppointments.description;
    expect(d).toMatch(/When RESCHEDULING this list is step 1, NOT the end of the turn:/i);
    expect(d).toContain("crm_find_free_slots");
    expect(d).toContain("crm_reschedule_appointment");

    expect(d).toMatch(/antes de (falar com|responder ao) cliente|s[óo] ent[ãa]o responda/i);
  });


  it("⭐ book_appointment (the CHOSEN timetable path) also sends you to reschedule back", () => {
    const d = crmBookAppointment.description;
    expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
    expect(d).toContain("crm_reschedule_appointment");


    expect(d).toMatch(/j[áa].*compromisso.*(marcado|existe)|compromisso j[áa] marcado/i);

    expect(d).toContain("crm_list_appointments");
  });
});
