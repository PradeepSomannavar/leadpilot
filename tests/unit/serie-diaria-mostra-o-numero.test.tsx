
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { RelatorioComJanela } from "@/hooks/reports/useActivityReport";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children: React.ReactNode;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import { ActivityReportClient } from "@/app/app/activities/_components/ActivityReportClient";
import { apiClient } from "@/lib/api/client";

const REPORT: RelatorioComJanela = {
  window: { from: "2026-10-20T00:00:00.000Z", to: "2026-10-23T00:00:00.000Z" },
  total: 17,
  resumo: { pessoas: 10, agentes: 5, automatico: 2 },
  atores: [],
  tipos: [],
  dias: [
    { data: "2026-10-20", rotulo: "20/10", quantidade: 4 },
    { data: "2026-10-21", rotulo: "21/10", quantidade: 0 },
    { data: "2026-10-22", rotulo: "22/10", quantidade: 13 },
  ],
  atividades: [],
  truncado: false,
  vocabulario: { lead: "Lead", deal: "Deal", won: "Won", lost: "Lost" },
};

describe("the daily series of Reports", () => {
  it("each day shows the quantity as text, hidden only where there is hover", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: REPORT });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ActivityReportClient />
      </QueryClientProvider>,
    );

    const series = await screen.findByTestId("serie-diaria");
    const barras = Array.from(series.querySelectorAll<HTMLElement>("[data-dia]"));
    expect(barras).toHaveLength(3);

    const read = barras.map((bar) => {
      const column = bar.parentElement!;
      const number = Array.from(column.querySelectorAll("span")).find(
        (s) => s.textContent === bar.dataset.quantidade,
      );
      return {
        dia: bar.dataset.dia,
        texto: number?.textContent ?? null,
        classes: (number?.getAttribute("class") ?? "").split(/\s+/),
      };
    });


    expect(read.map((l) => [l.dia, l.texto])).toEqual([
      ["2026-10-20", "4"],
      ["2026-10-21", "0"],
      ["2026-10-22", "13"],
    ]);
    for (const l of read) {

      expect(l.classes, l.dia).toContain("[@media(hover:hover)]:sr-only");
      expect(l.classes, l.dia).not.toContain("sr-only");
      expect(l.classes, l.dia).not.toContain("hidden");
    }
  });
});

describe("the Activity timeline on mobile", () => {
  it("the business link is 44px high and the motif breaks long words, just below md", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        ...REPORT,
        atividades: [
          {
            id: "a1",
            type: "lead.lost",
            rotulo: "Lost",
            quando: "2026-10-22T12:00:00.000Z",
            atorNome: "Ana",
            atorForma: "filled",
            motivo: "https://exemplo.com/um-link-sem-espaco-nenhum-que-passaria-da-tela",
            negocioId: "11111111-2222-3333-4444-555555555555",
            negocioTitulo: "Pedido da Ana",
            contatoId: null,
            contatoNome: null,
          },
        ],
      } satisfies RelatorioComJanela,
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ActivityReportClient />
      </QueryClientProvider>,
    );

    const list = await screen.findByTestId("lista-de-atividades");
    const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

    const link = list.querySelector('a[href="/app/leads/11111111-2222-3333-4444-555555555555"]');
    expect(link?.textContent).toBe("Pedido da Ana");
    expect(classes(link)).toEqual(
      expect.arrayContaining(["max-md:inline-flex", "max-md:min-h-11", "max-md:items-center"]),
    );
    expect(classes(link).filter((c) => /min-h/.test(c) && !c.startsWith("max-md:"))).toEqual([]);

    const reason = Array.from(list.querySelectorAll("span")).find((s) =>
      s.textContent?.startsWith("https://exemplo.com/"),
    );
    expect(classes(reason ?? null)).toEqual(
      expect.arrayContaining(["max-md:wrap-anywhere", "md:truncate"]),
    );
    expect(classes(reason ?? null)).not.toContain("truncate");
  });
});
