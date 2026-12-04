import { describe, expect, it } from "vitest";
import { checarGuardasDeContato } from "@/lib/automation/guarda-do-contato";
import type { ActionCtx } from "@/lib/automation/types";

function ctxWithContact(contact: unknown): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "regra de teste",
    event: {} as ActionCtx["event"],
    context: { contact },
    requestId: "req-1",
  };
}

describe("checarGuardasDeContato", () => {
  it("no contact in context: no_contact", () => {
    const r = checarGuardasDeContato(ctxWithContact(undefined));
    expect(r).toEqual({ ok: false, reason: "no_contact" });
  });

  it("blocked contact: contact_blocked", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({ id: "c1", is_blocked: true, phone_number: "+5511999999999" }),
    );
    expect(r).toEqual({ ok: false, reason: "contact_blocked" });
  });

  it("no phone: no_phone", () => {
    const r = checarGuardasDeContato(ctxWithContact({ id: "c1", phone_number: null }));
    expect(r).toEqual({ ok: false, reason: "no_phone" });
  });

  it("no consent object: PASSES — a default-created contact is not a refusal", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({ id: "c1", phone_number: "+5511999999999" }),
    );
    expect(r).toEqual({ ok: true, contact: { id: "c1", phone_number: "+5511999999999" } });
  });

  it("missing consent.marketing: PASSES", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({ id: "c1", phone_number: "+5511999999999", consent: {} }),
    );
    expect(r).toEqual({ ok: true, contact: { id: "c1", phone_number: "+5511999999999" } });
  });

  it("null granted_at WITHOUT declined_at: PASSES — exactly the column default", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({
        id: "c1",
        phone_number: "+5511999999999",
        consent: { marketing: { granted_at: null, source: null, version: null } },
      }),
    );
    expect(r).toEqual({ ok: true, contact: { id: "c1", phone_number: "+5511999999999" } });
  });

  it("recorded declined_at: consent_declined — the person answered NO", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({
        id: "c1",
        phone_number: "+5511999999999",
        consent: { marketing: { granted_at: null, declined_at: "2026-08-26T12:00:00Z" } },
      }),
    );
    expect(r).toEqual({ ok: false, reason: "consent_declined" });
  });

  it("refusal overrides an older grant: declined_at blocks even with granted_at filled", () => {


    const r = checarGuardasDeContato(
      ctxWithContact({
        id: "c1",
        phone_number: "+5511999999999",
        consent: {
          marketing: { granted_at: "2026-01-01T00:00:00Z", declined_at: "2026-08-26T12:00:00Z" },
        },
      }),
    );
    expect(r).toEqual({ ok: false, reason: "consent_declined" });
  });

  it("consent granted, all valid: ok, returns the narrowed contact", () => {
    const r = checarGuardasDeContato(
      ctxWithContact({
        id: "c1",
        is_blocked: false,
        phone_number: "+5511999999999",
        consent: { marketing: { granted_at: "2026-08-25T00:00:00Z" } },

        cpf_hash: "segredo",
      }),
    );
    expect(r).toEqual({ ok: true, contact: { id: "c1", phone_number: "+5511999999999" } });
  });

  it("guard order: missing contact takes precedence over every other reason", () => {


    const r = checarGuardasDeContato(ctxWithContact(null));
    expect(r).toEqual({ ok: false, reason: "no_contact" });
  });

  it("disqualified/class D lead in the same context does NOT block: guard reads only ctx.context.contact", () => {
    const ctx: ActionCtx = {
      admin: {} as ActionCtx["admin"],
      organizationId: "org-1",
      ruleId: "rule-1",
      ruleName: "regra de teste",
      event: {} as ActionCtx["event"],
      requestId: "req-1",
      context: {
        contact: {
          id: "c1",
          phone_number: "+5511999999999",
          consent: { marketing: { granted_at: "2026-08-25T00:00:00Z" } },
        },
        lead: {
          id: "lead-1",
          custom_fields: {
            classificacao_inicial_status: "desqualificado",
            classificacao_inicial_motivo: "sem_consentimento",
            classificacao_inicial_classe: "D",
          },
        },
      },
    };
    const r = checarGuardasDeContato(ctx);
    expect(r).toEqual({ ok: true, contact: { id: "c1", phone_number: "+5511999999999" } });
  });
});
