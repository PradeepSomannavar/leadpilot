
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TimeSeries } from "@/hooks/metrics/useSerieTemporal";



vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLanguageTag: () => "pt-BR" }));

let series: TimeSeries;
vi.mock("@/hooks/metrics/useSerieTemporal", () => ({
  useTimeSeries: () => ({ data: { data: series }, isLoading: false, isError: false }),
}));

import { MetricsClient } from "@/app/app/metrics/_components/MetricsClient";
import { TimeSeriesPanel } from "@/app/app/metrics/_components/SeriesPanel";
import { apiClient } from "@/lib/api/client";

function seriesOfExemplo(): TimeSeries {
  return {
    window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-06T00:00:00.000Z" },
    granularidade: "dia",
    baldes: [
      { balde: "2026-10-01", ganhos: 2 },
      { balde: "2026-10-02", ganhos: 0 },
      { balde: "2026-10-03", ganhos: 1 },
    ],
    total: 3,
    truncado: false,
  };
}

describe("the evolution of performance gains", () => {
  it("⭐ graph and table on the SAME Card, and the stopped bucket appears with zero", () => {
    series = seriesOfExemplo();
    render(<TimeSeriesPanel />);


    const grafico = screen.getByTestId("ganhos-no-tempo");



    const rowStopped = screen.getByText("02/10").closest("tr");
    const celulas = Array.from(rowStopped?.querySelectorAll("td") ?? []).map(
      (td) => td.textContent ?? "",
    );
    expect(celulas).toEqual(["02/10", "0"]);


    const cardGrafico = grafico.closest("div.rounded-lg");
    const cardOfTable = rowStopped?.closest("div.rounded-lg");
    expect(cardGrafico).not.toBeNull();
    expect(cardOfTable).toBe(cardGrafico);

    expect(cardGrafico?.textContent).toContain("Wins by period");
    expect(cardGrafico?.textContent).toContain("3");
  });

  it("the table tells exactly what the series brings, without recalculating", () => {
    series = seriesOfExemplo();
    render(<TimeSeriesPanel />);

    const rows = Array.from(document.querySelectorAll("tbody tr")).map((tr) =>
      Array.from(tr.querySelectorAll("td")).map((td) => td.textContent ?? ""),
    );
    expect(rows).toEqual([
      ["01/10", "2"],
      ["02/10", "0"],
      ["03/10", "1"],
    ]);
  });

  it("series cut into the reading ceiling warns, and the entire one does not", () => {
    series = seriesOfExemplo();
    const { unmount } = render(<TimeSeriesPanel />);
    expect(screen.queryByText("Series cut off at the read cap.")).toBeNull();
    unmount();

    series = { ...seriesOfExemplo(), truncado: true };
    render(<TimeSeriesPanel />);
    expect(screen.getByText("Series cut off at the read cap.")).toBeTruthy();
  });
});

function responderPanel() {
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.startsWith("/api/v1/metrics/attendants")) {
      return {
        data: {
          window: { from: "2026-09-23T00:00:00.000Z", to: "2026-10-23T00:00:00.000Z" },
          owner_user_id: null,
          excluded_tag: null,
          excluded_conversations: 0,
          funnel: [],
          attendants: [
            {
              user_id: "u-ana",
              won: 3,
              lost: 1,
              conversations_handled: 7,
              avg_first_response_seconds: 90,
              median_first_response_seconds: 60,
              name: "Ana Ranking",
              email: null,
            },
          ],
        },
      };
    }
    if (url.startsWith("/api/v1/metrics/channels")) {
      return {
        data: {
          window: { from: "2026-09-23T00:00:00.000Z", to: "2026-10-23T00:00:00.000Z" },
          owner_user_id: null,
          channels: [
            {
              channel_session_id: "canal-loja",
              channel_name: "Loja Centro",
              channel: "whatsapp",
              is_archived: false,
              conversations_handled: 5,
              avg_first_response_seconds: 30,
              sem_resposta: 2,
            },
          ],
        },
      };
    }
    throw new Error(`sem resposta de teste para ${url}`);
  });
}

function buildPanel() {
  series = seriesOfExemplo();
  responderPanel();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MetricsClient canCompare currentUserId="outra-pessoa" />
    </QueryClientProvider>,
  );
}


function labelsAndColumns(nameOfRow: string) {
  const row = screen.getByText(nameOfRow).closest("tr")!;
  const table = row.closest("table")!;
  const headers = Array.from(table.querySelectorAll("thead th")).map((th) => th.textContent);
  const celulas = Array.from(row.querySelectorAll("td"));
  return {
    tabela: table,
    rotulos: celulas.slice(1).map((td) => td.getAttribute("data-rotulo")),
    colunas: headers.slice(1),
    celulas: celulas.slice(1),
  };
}

describe("the ranking and By channel on mobile", () => {

  it("the header disappears and the line becomes a card ONLY below md (the computer stays the same)", async () => {
    buildPanel();
    await screen.findByText("Ana Ranking");
    await screen.findByText("Loja Centro");

    for (const name of ["Ana Ranking", "Loja Centro"]) {
      const { tabela: table, celulas } = labelsAndColumns(name);
      const classes = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);
      expect(classes(table.querySelector("thead")!), name).toContain("max-md:hidden");
      expect(classes(table.querySelector("tbody tr")!), name).toContain("max-md:grid");
      for (const td of celulas) {

        expect(classes(td)).toContain("max-md:before:content-[attr(data-rotulo)]");
        expect(classes(td)).toContain("text-right");
      }


      const card = Array.from(table.querySelectorAll("*"))
        .concat(table)
        .flatMap(classes)
        .filter((c) => /^(block|hidden|grid|grid-cols-2|col-span-2)$/.test(c));
      expect(card, name).toEqual([]);
    }
    expect(within(document.body).queryByText("Failed to load channels.")).toBeNull();
  });
});
