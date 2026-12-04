import { beforeEach, describe, expect, it } from "vitest";

import {
  ehEcoLocal,
  liberarEcoLocal,
  limparEcosLocais,
  marcarEcoLocal,
} from "@/lib/kanban/local-echo";

const LEAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const T_0 = 1_000_000;

describe("eco local do pulso", () => {
  beforeEach(() => limparEcosLocais());

  it("suppresses ALL writings of the same action, not just the first", () => {
    marcarEcoLocal(LEAD, T_0);
    expect(ehEcoLocal(LEAD, T_0 + 60)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 172)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 400)).toBe(true);
  });

  it("the window is the REAL time of the mutation, not a constant", () => {


    marcarEcoLocal(LEAD, T_0);
    expect(ehEcoLocal(LEAD, T_0 + 3_000)).toBe(true);
    liberarEcoLocal(LEAD, T_0 + 3_200);
    expect(ehEcoLocal(LEAD, T_0 + 3_900)).toBe(true);
  });

  it("After settling, the gap is short and ends", () => {
    marcarEcoLocal(LEAD, T_0);
    liberarEcoLocal(LEAD, T_0 + 200);
    expect(ehEcoLocal(LEAD, T_0 + 1_200)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 1_201)).toBe(false);
  });

  it("mutation that never takes hold falls into the safety net", () => {


    marcarEcoLocal(LEAD, T_0);
    expect(ehEcoLocal(LEAD, T_0 + 4_000)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 4_001)).toBe(false);
  });

  it("does not suppress lead event that I have not touched", () => {
    marcarEcoLocal(LEAD, T_0);
    expect(ehEcoLocal(OTHER, T_0 + 10)).toBe(false);
  });

  it("releasing a lead without a brand does not create any brand", () => {


    liberarEcoLocal(LEAD, T_0);
    expect(ehEcoLocal(LEAD, T_0 + 1)).toBe(false);
  });

  it("a new action reopens the window of an already established lead", () => {
    marcarEcoLocal(LEAD, T_0);
    liberarEcoLocal(LEAD, T_0 + 100);
    marcarEcoLocal(LEAD, T_0 + 5_000);
    expect(ehEcoLocal(LEAD, T_0 + 7_000)).toBe(true);
  });
});

describe("overlapping actions on the same lead", () => {
  beforeEach(() => limparEcosLocais());

  it("the onSettled of the first does NOT release the mark with the second in flight", () => {
    marcarEcoLocal(LEAD, T_0);
    marcarEcoLocal(LEAD, T_0 + 300);
    liberarEcoLocal(LEAD, T_0 + 800);



    expect(ehEcoLocal(LEAD, T_0 + 2_500)).toBe(true);

    liberarEcoLocal(LEAD, T_0 + 2_600);
    expect(ehEcoLocal(LEAD, T_0 + 3_500)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 3_601)).toBe(false);
  });

  it("the common timeline (B sits right after A) would already work without a counter", () => {
    marcarEcoLocal(LEAD, T_0);
    marcarEcoLocal(LEAD, T_0 + 200);
    liberarEcoLocal(LEAD, T_0 + 300);
    liberarEcoLocal(LEAD, T_0 + 500);
    expect(ehEcoLocal(LEAD, T_0 + 1_400)).toBe(true);
  });

  it("A sits and B HANGS: the mark is valid for the fallback of B, not for the clearance of A", () => {
    marcarEcoLocal(LEAD, T_0);
    marcarEcoLocal(LEAD, T_0 + 200);
    liberarEcoLocal(LEAD, T_0 + 300);
    expect(ehEcoLocal(LEAD, T_0 + 3_000)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 4_201)).toBe(false);
  });

  it("fallback counts from the most recent action, not the first", () => {
    marcarEcoLocal(LEAD, T_0);
    marcarEcoLocal(LEAD, T_0 + 3_000);
    expect(ehEcoLocal(LEAD, T_0 + 6_000)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 7_001)).toBe(false);
  });

  it("releasing more times than you marked does not leave the counter negative", () => {


    marcarEcoLocal(LEAD, T_0);
    liberarEcoLocal(LEAD, T_0 + 100);
    liberarEcoLocal(LEAD, T_0 + 150);
    liberarEcoLocal(LEAD, T_0 + 200);
    expect(ehEcoLocal(LEAD, T_0 + 1_150)).toBe(true);
    expect(ehEcoLocal(LEAD, T_0 + 1_300)).toBe(false);
  });
});
