import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

function viewer(type: string): string {
  return `
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;
    select 'EMITIU:' || public.emit_event('${type}', 'contact', '${GOV_CONTACT_1}'::uuid,
      '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
    rollback;`;
}

beforeAll(() => {
  seedGov();
});

describe("0551 — emit_event reserves contact.birthday to server", () => {
  it("a viewer does NOT emit contact.birthday — 42501", () => {
    let error: string | null = null;
    try {
      sql(viewer("contact.birthday"));
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "um viewer emitiu contact.birthday SEM erro").not.toBeNull();

    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: SAME viewer emits an unreserved type", () => {


    expect(sql(viewer("contact.tag_added"))).toContain("EMITIU:");
  });

  it("cron (without session) continues issuing contact.birthday", () => {
    const output = sql(`
      begin;
      select 'EMITIU:' || public.emit_event('contact.birthday', 'contact', '${GOV_CONTACT_1}'::uuid,
        '{"local_date":"2026-07-17"}'::jsonb, '{"actor_kind":"system"}'::jsonb, '${GOV_ORG}'::uuid);
      rollback;`);
    expect(output).toContain("EMITIU:");
  });
});
