import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const use = vi.hoisted(() => ({ totals: {} as Record<string, number | null> }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/components/ai/UsageFilters", () => ({ UsageFilters: () => null }));
vi.mock("@/components/ai/UsageChart", () => ({ UsageChart: () => null }));
vi.mock("@/hooks/ai/useAiUsage", () => ({
  useAiUsage: () => ({
    isLoading: false,
    data: {
      range: { from: "2026-11-01", to: "2026-11-15" },
      totals: use.totals,
      series: { cost_cents: [], total_tokens: [], p50_latency_ms: [] },
      by_kind: {},
    },
  }),
}));

import { UsageDashboardClient } from "@/app/app/ai/usage/_client";

function totals(over: Record<string, number | null>): Record<string, number | null> {
  return {
    cost_cents: 8,
    total_tokens: 1000,
    invocations: 318,
    input_tokens: 254400,
    cache_read_tokens: 0,
    cache_hit_rate: 0,
    cacheable_input_tokens: 0,
    cacheable_cache_read_tokens: 0,
    cacheable_invocations: 0,
    agent_turns: 0,
    avg_cost_per_turn_cents: null,
    p50_latency_ms: 800,
    p95_latency_ms: 1500,
    handoff_rate: 0,
    ...over,
  };
}

function cardOfRate(): HTMLElement {
  const label = screen.getByText("Cache rate");


  const card = label.parentElement;
  expect(card).toBeTruthy();
  return card as HTMLElement;
}

describe("Cache Rate card without caching call (#4362)", () => {
  it("without cacheable call in clipping, shows '—' and not '0%'", () => {
    use.totals = totals({ cacheable_invocations: 0, cache_hit_rate: 0 });
    render(<UsageDashboardClient agents={[]} initial={{}} />);

    const card = cardOfRate();
    expect(card).toHaveTextContent("—");
    expect(card).not.toHaveTextContent("0%");
    expect(card).toHaveTextContent(
      "no call in the period exceeds the size the provider keeps in cache",
    );
  });

  it("control: with cacheable call, shows the percentage", () => {
    use.totals = totals({ cacheable_invocations: 10, cache_hit_rate: 0.5 });
    render(<UsageDashboardClient agents={[]} initial={{}} />);

    const card = cardOfRate();
    expect(card).toHaveTextContent("50%");
    expect(card).not.toHaveTextContent("—");
  });
});
