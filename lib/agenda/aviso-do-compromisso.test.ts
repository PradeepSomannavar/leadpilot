import { describe, expect, it } from "vitest";

import { payloadDoAviso } from "./aviso-do-compromisso";

const BASE = {
  appointmentId: "fff00000-0000-4000-8000-00000000000f",
  contactId: "ddd00000-0000-4000-8000-00000000000d",
  transicao: "confirmed",
  fuso: "America/Sao_Paulo",
  nomeDoTipo: "Limpeza de pele",
};

describe("notice payload", () => {
  it("carries time, status, type, and location while preserving the old contract", () => {
    const row = {
      starts_at: "2026-09-02T13:00:00.000Z",
      ends_at: "2026-09-02T13:30:00.000Z",
      status: "confirmed",
      location_kind: "in_person",
      location_details: "Sala 2",
      meeting_url: "https://meet.example.com/x",
    };
    const payload = payloadDoAviso({
      ...BASE,
      compromisso: row,
      tipo: { slug: "limpeza-de-pele", name: "Limpeza de pele" },
      leadIds: ["eee00000-0000-4000-8000-00000000000e"],
    });

    expect(payload).toMatchObject({
      appointment_id: BASE.appointmentId,
      contact_id: BASE.contactId,
      event_type_name: "Limpeza de pele",
      time_zone: "America/Sao_Paulo",
      transicao: "confirmed",
      inicio: "2026-09-02T13:00:00.000Z",
      fim: "2026-09-02T13:30:00.000Z",
      situacao: "confirmed",
      tipo: { slug: "limpeza-de-pele", nome: "Limpeza de pele" },
      lead_ids: ["eee00000-0000-4000-8000-00000000000e"],
    });
    expect(payload).not.toHaveProperty("owner");
    expect(payload).not.toHaveProperty("owner_user_id");
  });

  it("the written address and meeting link never enter the event", () => {
    const row = {
      location_kind: "in_person",
      location_details: "Sala 2 — Rua das Flores, 100",
      meeting_url: "https://meet.example.com/x",
    };
    const payload = payloadDoAviso({ ...BASE, compromisso: row });

    expect(payload.local).toEqual({ tipo: "in_person" });
    expect(payload).not.toHaveProperty("meeting_url");
    expect(JSON.stringify(payload)).not.toContain("Rua das Flores");
    expect(JSON.stringify(payload)).not.toContain("meet.example.com");
  });

  it("`situacao` is the column, `transicao` is the path — rescheduling does not change status", () => {
    const payload = payloadDoAviso({
      ...BASE,
      transicao: "rescheduled",
      compromisso: { status: "confirmed", starts_at: "2026-09-03T10:00:00.000Z" },
    });

    expect(payload.transicao).toBe("rescheduled");
    expect(payload.situacao).toBe("confirmed");
  });

  it("without reading the row, new fields become `null` and keys remain", () => {
    const payload = payloadDoAviso({ ...BASE, compromisso: null, tipo: null, leadIds: [] });

    expect(payload.inicio).toBeNull();
    expect(payload.fim).toBeNull();
    expect(payload.situacao).toBeNull();
    expect(payload.lead_ids).toEqual([]);
    expect(payload).toMatchObject({
      appointment_id: BASE.appointmentId,
      time_zone: "America/Sao_Paulo",
      tipo: { slug: null, nome: "Limpeza de pele" },
      local: { tipo: null },
    });
  });

  it("lead_ids does not duplicate the same deal", () => {
    const id = "eee00000-0000-4000-8000-00000000000e";
    const payload = payloadDoAviso({ ...BASE, leadIds: [id, id] });
    expect(payload.lead_ids).toEqual([id]);
  });
});
