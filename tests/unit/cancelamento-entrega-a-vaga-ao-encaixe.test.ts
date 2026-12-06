import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}


function bodyOfFunction(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`função não encontrada: ${signature}`);
  const next = source.indexOf("\nexport ", start + signature.length);
  return source.slice(start, next < 0 ? undefined : next);
}

describe("Cancellation gives away the vacancy", () => {
  const handler = read("app/api/v1/agenda/agendamentos/_handler.ts");

  it("`cancelarAgendamentoHandler` calls the fitting with the appointment that opened", () => {
    const body = bodyOfFunction(handler, "export async function cancelarAgendamentoHandler");
    expect(body).toContain("afterSlotReleased(");
    expect(body).toContain("appointmentId: atual.id");
  });

  it("the call comes AFTER the cancellation is recorded", () => {
    const body = bodyOfFunction(handler, "export async function cancelarAgendamentoHandler");


    expect(body.indexOf("alteraComRevisao(")).toBeGreaterThan(-1);
    expect(body.indexOf("afterSlotReleased(")).toBeGreaterThan(
      body.indexOf("alteraComRevisao("),
    );
  });

  it("docking does not drop cancellation response", () => {
    const body = bodyOfFunction(handler, "export async function cancelarAgendamentoHandler");
    expect(body).toMatch(/await afterSlotReleased\(/);
  });
});

describe("confirmation closes registration", () => {
  const handler = read("app/api/v1/agenda/agendamentos/_handler.ts");

  it("`alterarAgendamentoHandler` closes registration when the status becomes `confirmed`", () => {
    const body = bodyOfFunction(handler, "export async function alterarAgendamentoHandler");
    expect(body).toContain("closeConfirmedWaitlistOffer(");
    expect(body).toContain('"confirmed"');
  });
});

describe("cron releases the expired offer", () => {
  const route = read("app/api/v1/cron/agenda-expira-pendentes/route.ts");

  it("the snap sweep runs on the same round as the pendants", () => {
    expect(route).toContain("sweepExpiredOffers(admin");
  });

  it("what the scan did comes back in the response body", () => {
    expect(route).toContain("encaixes: encaixes.vencidas");
  });

  it("the disconnected module does not touch the table: the key comes before the query", () => {
    const source = read("lib/agenda/encaixe-supabase.ts");
    const scan = bodyOfFunction(source, "export async function sweepExpiredOffers");
    expect(scan.indexOf("isModuleEnabled(")).toBeGreaterThan(-1);
    expect(scan.indexOf("isModuleEnabled(")).toBeLessThan(scan.indexOf('from("calendar_waitlist")'));
    const gancho = bodyOfFunction(source, "export async function afterSlotReleased");
    expect(gancho.indexOf("isModuleEnabledWithMemo(")).toBeGreaterThan(-1);
    expect(gancho.indexOf("isModuleEnabledWithMemo(")).toBeLessThan(gancho.indexOf('from("calendar_waitlist")'));
  });
});

describe("every vacancy that opens calls the fit", () => {
  it("pending expiration passes each effective id", () => {
    const route = read("app/api/v1/cron/agenda-expira-pendentes/route.ts");
    expect(route.indexOf("afterSlotReleased(")).toBeGreaterThan(route.indexOf("efetivados"));
  });

  it("the cancellation coming from Google too", () => {
    expect(read("lib/agenda/google/mudanca-vinda-do-google.ts")).toContain("afterSlotReleased(");
  });
});

describe("the module is created by the provisioner (ADR-0002)", () => {
  const migration = read("supabase/migrations/20261106103010_9235_lista_de_espera_modulo_opcional.sql");
  const baseline = read("supabase/baseline.sql");
  const body = (sql: string) => {
    const start = sql.indexOf("create or replace function public.fn_lista_de_espera_provisionar()");
    return sql.slice(start, sql.indexOf("$f$;", start));
  };

  it("the table only exists within the function, in the two artifacts", () => {
    for (const sql of [migration, baseline]) {
      expect(sql.split("create table if not exists public.calendar_waitlist").length).toBe(2);
      expect(body(sql)).toContain("create table if not exists public.calendar_waitlist");
    }
  });

  it("the two artifacts have the same body", () => {
    expect(body(baseline)).toBe(body(migration));
  });

  it("core `source` CHECK does not change", () => {
    expect(migration).not.toContain("calendar_appointments_source_check");
    expect(baseline).not.toContain("'public_page','waitlist'");
  });
});
