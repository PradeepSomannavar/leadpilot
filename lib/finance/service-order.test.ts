import { describe, expect, it } from "vitest";

import { commissionPercentage, totalDoItem, type CommissionRule } from "./service-order";

const ANA = "11111111-1111-4111-8111-111111111111";
const BIA = "22222222-2222-4222-8222-222222222222";
const MANICURE = "33333333-3333-4333-8333-333333333333";
const PEDICURE = "44444444-4444-4444-8444-444444444444";

const rule = (over: Partial<CommissionRule>): CommissionRule => ({
  attendant_user_id: null,
  event_type_id: null,
  percent: 0,
  ...over,
});

describe("percentualDaComissao", () => {
  it("no commission rule legitimately means zero", () => {
    expect(commissionPercentage([], { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(0);
  });

  it("SERVICE rules apply to whoever serves", () => {
    const rules = [rule({ event_type_id: MANICURE, percent: 30 })];
    expect(commissionPercentage(rules, { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(30);
    expect(commissionPercentage(rules, { attendantUserId: BIA, eventTypeId: MANICURE })).toBe(30);
  });

  it("PERSON rules apply to whatever they do", () => {
    const rulesLocal = [rule({ attendant_user_id: ANA, percent: 40 })];
    expect(commissionPercentage(rulesLocal, { attendantUserId: ANA, eventTypeId: PEDICURE })).toBe(40);
    expect(commissionPercentage(rulesLocal, { attendantUserId: BIA, eventTypeId: PEDICURE })).toBe(0);
  });

  it("PERSON overrides SERVICE as the more specific rule", () => {
    const rulesLocal2 = [
      rule({ event_type_id: MANICURE, percent: 30 }),
      rule({ attendant_user_id: ANA, percent: 40 }),
    ];
    expect(commissionPercentage(rulesLocal2, { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(40);
  });

  it("PERSON + SERVICE overrides both, even with LOWER percentage", () => {
    const rulesLocal3 = [
      rule({ event_type_id: MANICURE, percent: 30 }),
      rule({ attendant_user_id: ANA, percent: 40 }),
      rule({ attendant_user_id: ANA, event_type_id: MANICURE, percent: 10 }),
    ];
    expect(commissionPercentage(rulesLocal3, { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(10);
  });

  it("exact rules for OTHER pairs do not affect this pair", () => {
    const rulesLocal4 = [
      rule({ attendant_user_id: BIA, event_type_id: MANICURE, percent: 90 }),
      rule({ event_type_id: MANICURE, percent: 30 }),
    ];
    expect(commissionPercentage(rulesLocal4, { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(30);
  });

  it("items without professionals use service rules, never person rules", () => {
    const rulesLocal5 = [
      rule({ attendant_user_id: ANA, percent: 40 }),
      rule({ event_type_id: MANICURE, percent: 30 }),
    ];
    expect(commissionPercentage(rulesLocal5, { attendantUserId: null, eventTypeId: MANICURE })).toBe(30);
  });

  it("items without services use person rules", () => {
    const rulesLocal6 = [rule({ attendant_user_id: ANA, percent: 40 })];
    expect(commissionPercentage(rulesLocal6, { attendantUserId: ANA, eventTypeId: null })).toBe(40);
  });

  it("equal-specificity ties choose the higher percentage", () => {
    const rulesLocal7 = [
      rule({ attendant_user_id: ANA, percent: 20 }),
      rule({ attendant_user_id: ANA, percent: 35 }),
    ];
    expect(commissionPercentage(rulesLocal7, { attendantUserId: ANA, eventTypeId: MANICURE })).toBe(35);
  });
});

describe("totalDoItem", () => {
  it("quantity times price minus item discount", () => {
    expect(totalDoItem({ quantidade: 2, precoUnitarioCents: 5000, descontoCents: 1000 })).toBe(9000);
  });

  it("no discount means quantity times price", () => {
    expect(totalDoItem({ quantidade: 3, precoUnitarioCents: 2500, descontoCents: 0 })).toBe(7500);
  });

  it("excessive discounts produce zero, never credit", () => {


    expect(totalDoItem({ quantidade: 1, precoUnitarioCents: 3000, descontoCents: 5000 })).toBe(0);
  });

  it("complimentary zero-value items are legitimate", () => {
    expect(totalDoItem({ quantidade: 1, precoUnitarioCents: 0, descontoCents: 0 })).toBe(0);
  });
});
