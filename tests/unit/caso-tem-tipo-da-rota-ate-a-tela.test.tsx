import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listarChamados, type ChamadoDaLista } from "@/lib/escalacao/chamados";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/app/app/ai/cases/_components/CaseDetail", () => ({
  CaseDetail: () => null,
}));

const { CaseList } = await import("@/app/app/ai/cases/_components/CaseList");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";


const ROW_DATABASE = {
  id: "case-1",
  title: "Quer marcar para quinta",
  summary: "A cliente pediu horário",
  blocker: "Preciso confirmar a agenda",
  status: "awaiting_human",
  kind: "agendamento",
  opened_at: "2026-09-14T10:00:00.000Z",
  conversation_id: "conv-1",
  source: "agent",
  closed_at: null,
  conversations: { contacts: { name: "Joana Prado", phone_number: "+5511999998888" } },
} as const;

function projetar(select: string, row: Record<string, unknown>): Record<string, unknown> {
  const top: string[] = [];
  let depth = 0;
  let current = "";
  for (const c of select) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      top.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  top.push(current);

  const output: Record<string, unknown> = {};
  for (const bruto of top) {
    const name = bruto.trim().split(":")[0]!.trim();
    if (name in row) output[name] = row[name];
  }
  return output;
}

function customerFake(): SupabaseClient {
  return {
    from: () => ({
      select: (columns: string, opts?: { count?: string; head?: boolean }) => {
        const chain: Record<string, unknown> = {};
        const answer = () =>
          opts?.head
            ? { data: null, error: null, count: 1 }
            : { data: [projetar(columns, ROW_DATABASE as never)], error: null, count: 1 };
        for (const m of ["eq", "in", "order", "limit"]) chain[m] = () => chain;
        chain.then = (r: (v: unknown) => unknown) => r(answer());
        return chain;
      },
    }),
  } as unknown as SupabaseClient;
}

function involve(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}


async function bodyOfRoute(): Promise<{ cases: ChamadoDaLista[]; open_count: number }> {
  const { chamados: calls, abertos: open } = await listarChamados(customerFake(), ORG, {
    estado: "abertos",
    visiveisPara: "todas",
  });
  return { cases: calls, open_count: open };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the subject of the case crosses the entire route", () => {
  it("the route projection returns the subject that came from the bank", async () => {
    const { cases } = await bodyOfRoute();

    expect(cases).toHaveLength(1);
    expect(
      cases[0]!.kind,
      "a rota engoliu o assunto entre a consulta e o JSON: a coluna existe no banco, a tela recebe `undefined` e mostra o rótulo genérico para todo caso — sem erro em lugar nenhum",
    ).toBe("agendamento");
  });

  it("and the screen writes the label of that subject, not the generic one", async () => {
    const body = await bodyOfRoute();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: body }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    involve(<CaseList />);

    await waitFor(() => expect(screen.getByTestId("case-item")).toBeInTheDocument());
    const row = screen.getByTestId("case-item");
    expect(
      row.textContent,
      "a fila mostra o rótulo genérico: quem tria não consegue separar 'quer marcar horário' de 'está reclamando' antes de abrir cada caso, que é a única coisa que esta feature serve para fazer",
    ).toContain("Hours");
    expect(row.textContent).not.toContain("Other");
  });

  it("subject that this build does not know falls into the generic instead of breaking the screen", async () => {
    const body = await bodyOfRoute();
    body.cases[0]!.kind = "troca-de-produto";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: body }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    involve(<CaseList />);

    await waitFor(() => expect(screen.getByTestId("case-item")).toBeInTheDocument());
    expect(screen.getByTestId("case-item").textContent).toContain("Other");
  });
});
