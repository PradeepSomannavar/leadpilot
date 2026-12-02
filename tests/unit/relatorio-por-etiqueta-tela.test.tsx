import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { Relatorios } from "@/app/app/activities/_components/Relatorios";
import { apiClient } from "@/lib/api/client";

const VIP = {
  etiqueta: "vip",
  conversas: 12,
  abertas: 4,
  resolvidas: 8,
  espera_media_segundos: 720,
  fatia: 75,
};
const DOUBT = {
  etiqueta: "duvida",
  conversas: 4,
  abertas: 4,
  resolvidas: 0,
  espera_media_segundos: null,
  fatia: 25,
};

function responder(report: object) {
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.startsWith("/api/v1/reports/tags")) return { data: report };
    if (url.startsWith("/api/v1/reports/activities")) return { data: { data: { total: 0 } } };
    return { data: [] };
  });
}

function build(tabInitial = "etiquetas") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Relatorios abaInicial={tabInitial} />
    </QueryClientProvider>,
  );
}

const WITH_DATA = {
  janela: { de: "2026-09-01", ate: "2026-09-07", tz: "America/Sao_Paulo" },
  linhas: [VIP, DOUBT],
  total_etiquetagens: 16,
  sem_dados: false,
  motivo: null,
  truncado: false,
};

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
});

describe("report by label on screen", () => {
  it("opens the tab, asks for the route with window and time zone, and draws each line with the label link", async () => {
    responder(WITH_DATA);
    build();


    expect(screen.getByRole("tab", { name: "Activities" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "By tag" })).toBeTruthy();

    await screen.findByTestId("tabela-por-etiqueta");


    const orders = vi
      .mocked(apiClient.get)
      .mock.calls.map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/v1/reports/tags"));
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatch(
      /^\/api\/v1\/reports\/tags\?de=\d{4}-\d{2}-\d{2}&ate=\d{4}-\d{2}-\d{2}&tz=.+$/,
    );


    const rows = screen.getAllByTestId("linha-de-etiqueta");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("vip");
    expect(rows[1]).toHaveTextContent("duvida");

    const links = screen.getAllByTestId("link-de-etiqueta");
    expect(links[0]).toHaveAttribute("href", "/app/inbox?filter=all&tag=vip");
    expect(links[1]).toHaveAttribute("href", "/app/inbox?filter=all&tag=duvida");


    expect(rows[0]).toHaveTextContent("12 min");
    expect(rows[1]).toHaveTextContent("—");
  });

  it("period without tagged conversation shows the reason for the route, not a table of zeros", async () => {
    responder({
      ...WITH_DATA,
      linhas: [],
      total_etiquetagens: 0,
      sem_dados: true,
      motivo: "nenhuma_conversa_com_etiqueta_no_periodo",
    });
    build();

    expect(await screen.findByText("No tagged conversations in this period")).toBeTruthy();
    expect(screen.queryByTestId("tabela-por-etiqueta")).toBeNull();
  });

  it("etiquette in use without period conversation is the other reason, and the screen says both", async () => {
    responder({
      ...WITH_DATA,
      linhas: [],
      total_etiquetagens: 0,
      sem_dados: true,
      motivo: "nenhuma_etiqueta_em_uso",
    });
    build();

    expect(await screen.findByText("No tags in use")).toBeTruthy();
  });

  it("route cut warns that the NUMBERS only count the most recent conversations", async () => {
    responder({ ...WITH_DATA, truncado: true });
    build();



    expect(await screen.findByTestId("aviso-de-corte")).toHaveTextContent(
      "The period exceeded the read limit: the numbers count only the most recent conversations.",
    );
  });

  it("on cell phones, the line becomes a card: each number has the name of the column, and the label link is 44px", async () => {
    responder(WITH_DATA);
    build();
    const table = await screen.findByTestId("tabela-por-etiqueta");

    const headers = Array.from(table.querySelectorAll("thead th")).map((th) => th.textContent);
    const [row] = screen.getAllByTestId("linha-de-etiqueta");
    const labels = Array.from(row!.querySelectorAll("td"))
      .map((td) => td.getAttribute("data-rotulo"))
      .filter((r) => r !== null);
    expect(labels).toEqual(["Conversations", "Open", "Resolved", "Average wait"]);
    expect(labels).toEqual(headers.slice(1, 5));

    const classes = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);
    expect(classes(table.querySelector("thead")!)).toContain("max-md:hidden");
    expect(classes(row!)).toContain("max-md:grid");

    const link = screen.getAllByTestId("link-de-etiqueta")[0]!;
    expect(classes(link)).toEqual(expect.arrayContaining(["max-md:inline-flex", "max-md:min-h-11"]));
  });

  it("route error does not leak any number: the screen says it failed", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error("boom"));
    build();

    expect(await screen.findByText("Error loading the report.")).toBeTruthy();
    expect(screen.queryByTestId("tabela-por-etiqueta")).toBeNull();
  });
});
