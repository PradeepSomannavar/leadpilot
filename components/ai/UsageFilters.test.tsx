import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { UsagePayload } from "@/lib/ai/usage/aggregate";

import { UsageFilters } from "./UsageFilters";
import { UsageDashboardClient } from "@/app/app/ai/usage/_client";

const replaceLocal = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceLocal }),
  useSearchParams: () => new URLSearchParams(search),
}));

vi.mock("@/hooks/ai/useAiUsage", () => ({
  useAiUsage: (f: { invocation_kind?: string }) =>
    f.invocation_kind
      ? { isLoading: true, data: undefined }
      : {
          isLoading: false,
          data: { by_kind: { agent_turn: 10, stage_classifier: 4 } } as unknown as UsagePayload,
        },
}));

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  replaceLocal.mockClear();
  search = "";
});

const userLocal = () => userEvent.setup({ delay: null });
const LIMIT_MS = 30_000;
const LEGACY_ITEMS = ["sentiment_check", "embed_chunk", "embed_query", "intent_classify"];

async function optionsOfType(user: ReturnType<typeof userLocal>): Promise<string[]> {
  const triggers = screen.getAllByRole("combobox");
  await user.click(triggers[1]!);
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((o) => o.textContent ?? "");
}

describe("UsageFilters — usage type", () => {
  it("Offers purposes from the period with registry labels and no legacy entries", { timeout: LIMIT_MS }, async () => {
    const user = userLocal();
    render(
      <UsageFilters
        agents={[]}
        kinds={["stage_classifier", "agent_turn", "purpose_sem_registro"]}
        initial={{}}
      />,
    );

    const options = await optionsOfType(user);
    expect(options).toEqual([
      "All",
      "Identify the lead's stage",
      "purpose_sem_registro",
      "Respond to the client",
    ]);
    for (const legacy of LEGACY_ITEMS) expect(options).not.toContain(legacy);
  });

  it("The selected value is the raw purpose and enters the URL used by the route", { timeout: LIMIT_MS }, async () => {
    const user = userLocal();
    render(<UsageFilters agents={[]} kinds={["stage_classifier", "agent_turn"]} initial={{}} />);

    await optionsOfType(user);
    await user.click(screen.getByRole("option", { name: "Identify the lead's stage" }));

    await vi.waitFor(() => expect(replaceLocal).toHaveBeenCalled(), { timeout: 2_000 });
    expect(replaceLocal.mock.calls.at(-1)?.[0]).toBe("?invocation_kind=stage_classifier");
  });

  it("Keeps the English label even with a Spanish locale", { timeout: LIMIT_MS }, async () => {
    const user = userLocal();
    render(
      <IdiomaProvider locale="es">
        <UsageFilters agents={[]} kinds={["agent_turn"]} initial={{}} />
      </IdiomaProvider>,
    );

    expect(await optionsOfType(user)).toEqual(["All", "Respond to the client"]);
  });

  it("A selected purpose absent from the period stays visible as its raw value", { timeout: LIMIT_MS }, async () => {
    const user = userLocal();
    render(<UsageFilters agents={[]} kinds={["agent_turn"]} initial={{ invocation_kind: "sentiment_check" }} />);

    expect(await optionsOfType(user)).toEqual(["All", "Respond to the client", "sentiment_check"]);
  });
});

describe("UsageDashboardClient — filtering does not shrink the options", () => {
  it("With one type selected, other types in the period remain available", { timeout: LIMIT_MS }, async () => {
    search = "invocation_kind=stage_classifier";
    const user = userLocal();
    render(<UsageDashboardClient agents={[]} initial={{ invocation_kind: "stage_classifier" }} />);

    expect(await optionsOfType(user)).toEqual([
      "All",
      "Identify the lead's stage",
      "Respond to the client",
    ]);
  });
});
