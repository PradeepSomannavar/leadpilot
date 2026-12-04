import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DoneClient } from "@/app/onboarding/done/_client";
import type { ItemDoResumo } from "@/lib/onboarding/passos";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/app/actions/onboarding/finishOnboarding", () => ({
  finishOnboarding: vi.fn(async () => ({ ok: true })),
}));

function item(segment: string, field: { feito?: boolean; pulado?: boolean } = {}): ItemDoResumo {
  const { feito: done = true, pulado: skipped = false } = field;
  return { segmento: segment, rotulo: segment, feito: done, pulado: skipped };
}


function allCumpridos(): ItemDoResumo[] {
  return [
    item("welcome"),
    item("connect-whatsapp"),
    item("setup-ai"),
    item("funil"),
    item("testar"),
    item("invite-team"),
  ];
}

function screenLocal(items: ItemDoResumo[], inAr: boolean): string {
  render(<DoneClient itens={items} pecas={[]} noAr={inAr} />);
  return document.body.textContent ?? "";
}

describe("the last page of the wizard agrees with the bank", () => {
  beforeEach(() => vi.clearAllMocks());

  it("skipped the AI and the agent was not published: it does not say that it is standing", () => {
    const items = allCumpridos().map((i) =>
      i.segmento === "setup-ai" ? item("setup-ai", { feito: false, pulado: true }) : i,
    );

    const text = screenLocal(items, false);

    expect(text, "a tela prometeu o que a pessoa pulou").not.toContain("já está de pé");
    expect(text).toContain("Almost there!");
    expect(text).toContain(
      "The AI step was left for later: it hasn't been trained or put online yet.",
    );
  });

  it("trained but in draft: says the service was not published", () => {
    const text = screenLocal(allCumpridos(), false);

    expect(text).not.toContain("já está de pé");
    expect(text).toContain("Almost there!");
    expect(text).toContain(
      "It's already been trained, but the assistant hasn't been published yet — it's still a draft.",
    );
  });

  it("in the air and without any pending issues: it’s the usual phrase", () => {
    const text = screenLocal(allCumpridos(), true);

    expect(text).toContain("All set!");
    expect(text).toContain("Your employee is set up. From here on, just keep an eye on it.");
  });

  it("in the air with a jumping step that is NOT the AI: it remains standing, because it really is", () => {
    const items = allCumpridos().map((i) =>
      i.segmento === "connect-whatsapp" ? item("connect-whatsapp", { feito: false, pulado: true }) : i,
    );

    const text = screenLocal(items, true);

    expect(text).toContain("All set!");
    expect(text).toContain(
      "Your employee is already up and running. What you left for later is still waiting for you.",
    );
  });
});
