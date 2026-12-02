import { describe, expect, it } from "vitest";

import { eixoDoDossie } from "@/lib/leads/timeline-query";

const LEAD = "11111111-1111-4111-8111-111111111111";
const IRMAO = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";

describe("eixoDoDossie", () => {
  it("no contact, no second side — caller uses simple equality", () => {


    expect(eixoDoDossie(LEAD, null)).toBeNull();
  });

  it("anchors in the lead — the door that the contactless business didn’t have", () => {
    expect(eixoDoDossie(LEAD, CONTACT)).toContain(`lead_id.eq.${LEAD}`);
  });

  it("preserves CONVERSATION activity: lead contact AND null lead_id, together", () => {
    const eixo = eixoDoDossie(LEAD, CONTACT)!;
    expect(eixo).toMatch(/and\([^)]*contact_id\.eq\.33333333-3333-4333-8333-333333333333[^)]*\)/);
    expect(eixo).toMatch(/and\([^)]*lead_id\.is\.null[^)]*\)/);
  });

  it("the BROTHER business is left out: neither side names it", () => {
    expect(eixoDoDossie(LEAD, CONTACT)).not.toContain(IRMAO);
  });

  it("the contact side NEVER appears without the null lead constraint", () => {
    const eixo = eixoDoDossie(LEAD, CONTACT)!;
    const withoutRestriction = eixo.replace(/and\([^)]*\)/g, "");
    expect(withoutRestriction).not.toContain("contact_id");
  });
});
