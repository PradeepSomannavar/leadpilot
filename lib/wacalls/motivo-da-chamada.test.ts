import { describe, expect, it } from 'vitest';

import { motivoDaChamadaEmPortugues } from '@/lib/wacalls/motivo-da-chamada';

describe("Call reason in Portuguese", () => {
  it.each([
    ['user_ended', /caller hung up/i],
    ['timeout', /The phone rang and nobody answered\./i],
    ['do_not_disturb', /The device was in "do not disturb" mode\./i],
    ['busy', /line was busy/i],
    ['declined', /call was declined/i],
  ])("%s becomes human wording without exposing the token", (raw, expected) => {
    const phrase = motivoDaChamadaEmPortugues(raw);
    expect(phrase).toMatch(expected);
    expect(phrase).not.toBe(raw);
  });

  it("Unknown build reasons state uncertainty AND show raw text", () => {
    const phraseLocal = motivoDaChamadaEmPortugues('network_congestion');
    expect(phraseLocal).toContain('network_congestion');
    expect(phraseLocal).toMatch(/The call ended for a reason we don't know how to translate yet \(/i);
  });

  it("Absent reasons produce neither reassuring wording nor empty strings", () => {
    for (const empty of [null, undefined, '', '   ']) {
      const phraseLocal2 = motivoDaChamadaEmPortugues(empty);
      expect(phraseLocal2.length).toBeGreaterThan(10);
      expect(phraseLocal2).toMatch(/The call ended without WhatsApp reporting the reason\./i);
    }
  });
});
