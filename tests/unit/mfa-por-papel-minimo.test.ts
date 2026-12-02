import { describe, expect, it } from "vitest";

import {
  avaliaPoliticaDeMfa,
  politicaDaEmpresa,
  type PoliticaDeMfa,
} from "@/lib/auth/politica-mfa";


const BASE: PoliticaDeMfa = {
  role: "agent",
  isPlatformAdmin: false,
  plataformaExige: null,
  empresaExige: false,
};

const WITHOUT_CONFIG: PoliticaDeMfa = { ...BASE, role: "admin" };

describe("evaluatePoliticaDeMfa — minimum role of the organization", () => {
  it("min_role 'agent': the agent is obligated, the viewer is not", () => {

    const agent = avaliaPoliticaDeMfa({ ...BASE, role: "agent", papelMinimo: "agent" });
    expect(agent.exige).toBe(true);


    expect(agent.bloqueia).toBe(true);
    expect(agent.prazoAte).toBeNull();

    const viewer = avaliaPoliticaDeMfa({ ...BASE, role: "viewer", papelMinimo: "agent" });
    expect(viewer.exige).toBe(false);
    expect(viewer.bloqueia).toBe(false);
    expect(viewer.prazoAte).toBeNull();
  });

  it("the minimum role reaches everyone ABOVE him, not just the exact level", () => {
    for (const role of ["agent", "manager", "admin"] as const) {
      const r = avaliaPoliticaDeMfa({ ...BASE, role, papelMinimo: "agent" });
      expect(r.exige, role).toBe(true);
      expect(r.bloqueia, role).toBe(true);
    }
  });

  it("min_role 'admin' plays today's clipping: admin only", () => {
    for (const role of ["manager", "agent", "viewer"] as const) {
      expect(avaliaPoliticaDeMfa({ ...BASE, role, papelMinimo: "admin" }).exige, role).toBe(false);
    }
    expect(avaliaPoliticaDeMfa({ ...BASE, role: "admin", papelMinimo: "admin" }).exige).toBe(true);
  });

  it("min_role 'none' doesn't reach anyone, even with legacy mfa_required turned on", () => {


    expect(
      avaliaPoliticaDeMfa({ ...BASE, role: "admin", papelMinimo: "none", empresaExige: true }).exige,
    ).toBe(false);
  });

  it("`ai_operator` is left out — he is never the role of `user_organizations`", () => {


    expect(avaliaPoliticaDeMfa({ ...BASE, role: "ai_operator", papelMinimo: "agent" }).exige).toBe(
      false,
    );
  });

  it("Paperless solved, don't charge for paper", () => {
    expect(
      avaliaPoliticaDeMfa({ ...BASE, role: undefined, papelMinimo: "agent" }).exige,
    ).toBe(false);
  });

  it("CONTROL — organization without any configuration continues to NOT require", () => {
    for (const role of ["admin", "manager", "agent", "viewer"] as const) {
      const r = avaliaPoliticaDeMfa({ ...WITHOUT_CONFIG, role });
      expect(r.exige, role).toBe(false);
      expect(r.bloqueia, role).toBe(false);
      expect(r.prazoAte, role).toBeNull();
    }
    expect(avaliaPoliticaDeMfa({ ...WITHOUT_CONFIG, role: undefined }).exige).toBe(false);
  });

  it("CONTROL — mfa_required true WITHOUT min_role continues to require admin, like today", () => {


    expect(avaliaPoliticaDeMfa({ ...BASE, role: "admin", empresaExige: true })).toEqual({
      exige: true,
      bloqueia: true,
      prazoAte: null,
    });
    for (const role of ["manager", "agent", "viewer"] as const) {
      const r = avaliaPoliticaDeMfa({ ...BASE, role, empresaExige: true });
      expect(r.exige, role).toBe(false);
      expect(r.bloqueia, role).toBe(false);
    }
    expect(avaliaPoliticaDeMfa({ ...BASE, role: undefined, empresaExige: true }).exige).toBe(false);
  });
});

describe("evaluatePoliticaDeMfa — shortage", () => {
  const NOW = new Date("2026-10-01T12:00:00.000Z");
  const CHANGED = "2026-09-24T12:00:00.000Z";
  const ACCEPTED = "2026-09-20T12:00:00.000Z";

  it("within the deadline: already REQUIRES but NOT yet blocking, and the deadline comes in the response", () => {
    const r = avaliaPoliticaDeMfa({
      ...BASE,
      role: "agent",
      papelMinimo: "agent",
      diasDeCarencia: 7,
      mudouEm: CHANGED,
      aceitoEm: ACCEPTED,
      agora: NOW,
    });
    expect(r.exige).toBe(true);
    expect(r.bloqueia).toBe(false);

    expect(r.prazoAte?.toISOString()).toBe("2026-10-01T12:00:00.000Z");
  });

  it("the person's youngest accepted_at is the one who anchors their neediness", () => {
    const r = avaliaPoliticaDeMfa({
      ...BASE,
      role: "agent",
      papelMinimo: "agent",
      diasDeCarencia: 7,
      mudouEm: CHANGED,

      aceitoEm: "2026-09-29T12:00:00.000Z",
      agora: NOW,
    });
    expect(r.bloqueia).toBe(false);
    expect(r.prazoAte?.toISOString()).toBe("2026-10-06T12:00:00.000Z");
  });

  it("after the deadline, it starts blocking", () => {
    const r = avaliaPoliticaDeMfa({
      ...BASE,
      role: "agent",
      papelMinimo: "agent",
      diasDeCarencia: 7,
      mudouEm: CHANGED,
      aceitoEm: ACCEPTED,
      agora: new Date("2026-10-01T12:00:01.000Z"),
    });
    expect(r.exige).toBe(true);
    expect(r.bloqueia).toBe(true);
    expect(r.prazoAte).toBeNull();
  });

  it("grace period 0 (or absent) is immediate blocking", () => {
    for (const days of [0, undefined, null] as const) {
      const r = avaliaPoliticaDeMfa({
        ...BASE,
        role: "admin",
        papelMinimo: "admin",
        diasDeCarencia: days,
        mudouEm: CHANGED,
        agora: NOW,
      });
      expect(r.bloqueia, String(days)).toBe(true);
      expect(r.prazoAte, String(days)).toBeNull();
    }
  });

  it("the platform has no grace period: the platform admin blocks it immediately", () => {
    expect(
      avaliaPoliticaDeMfa({
        ...BASE,
        role: "viewer",
        isPlatformAdmin: true,
        plataformaExige: true,
        diasDeCarencia: 30,
        mudouEm: CHANGED,
        agora: NOW,
      }),
    ).toEqual({ exige: true, bloqueia: true, prazoAte: null });
  });

  it("grace period without anchor (no changeEm nor acceptedEm) does not postpone: blocks immediately", () => {


    expect(
      avaliaPoliticaDeMfa({
        ...BASE,
        role: "agent",
        papelMinimo: "agent",
        diasDeCarencia: 7,
        agora: NOW,
      }),
    ).toEqual({ exige: true, bloqueia: true, prazoAte: null });
  });

  it("CONTROL — legacy grace period does not change: mfa_required true without min_role blocks now", () => {
    expect(
      avaliaPoliticaDeMfa({
        ...BASE,
        role: "admin",
        empresaExige: true,
        diasDeCarencia: 0,
        aceitoEm: ACCEPTED,
        agora: NOW,
      }),
    ).toEqual({ exige: true, bloqueia: true, prazoAte: null });
  });
});

describe("companypolitics — reading `settings.security`", () => {
  it("without the key, returns the default: no one obliged and zero grace period", () => {


    expect(politicaDaEmpresa(null)).toEqual({ papelMinimo: null, diasDeCarencia: 0, mudouEm: null });
    expect(politicaDaEmpresa({})).toEqual({
      papelMinimo: null,
      diasDeCarencia: 0,
      mudouEm: null,
    });
    expect(politicaDaEmpresa({ security: {} })).toEqual({
      papelMinimo: null,
      diasDeCarencia: 0,
      mudouEm: null,
    });
    expect(politicaDaEmpresa({ llm: { provider: "anthropic" } })).toEqual({
      papelMinimo: null,
      diasDeCarencia: 0,
      mudouEm: null,
    });
  });

  it("reads the three new keys", () => {
    expect(
      politicaDaEmpresa({
        security: {
          mfa_required: true,
          mfa_required_min_role: "agent",
          mfa_grace_days: 7,
          mfa_policy_changed_at: "2026-09-24T12:00:00.000Z",
        },
      }),
    ).toEqual({
      papelMinimo: "agent",
      diasDeCarencia: 7,
      mudouEm: new Date("2026-09-24T12:00:00.000Z"),
    });
  });

  it("outside the list of roles becomes the default, and the grace period is cut in the range 0..30", () => {


    expect(
      politicaDaEmpresa({ security: { mfa_required_min_role: "owner", mfa_grace_days: 99 } }),
    ).toEqual({ papelMinimo: null, diasDeCarencia: 30, mudouEm: null });
    expect(
      politicaDaEmpresa({ security: { mfa_required_min_role: "agent", mfa_grace_days: -3 } }),
    ).toEqual({ papelMinimo: "agent", diasDeCarencia: 0, mudouEm: null });
    expect(
      politicaDaEmpresa({
        security: { mfa_required_min_role: "agent", mfa_grace_days: 400, mfa_policy_changed_at: "ontem" },
      }),
    ).toEqual({ papelMinimo: "agent", diasDeCarencia: 30, mudouEm: null });
    expect(politicaDaEmpresa("nada")).toEqual({
      papelMinimo: null,
      diasDeCarencia: 0,
      mudouEm: null,
    });
  });

  it("mfa_required true WITHOUT min_role remains legacy: minimum role becomes null (the fallback is from the rule)", () => {


    expect(politicaDaEmpresa({ security: { mfa_required: true } })).toEqual({
      papelMinimo: null,
      diasDeCarencia: 0,
      mudouEm: null,
    });
  });
});
