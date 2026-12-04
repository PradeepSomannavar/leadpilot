import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ImportarLeads } from "@/app/app/kanban/_components/ImportarLeads";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const SUMMARY = { total_linhas: 1, criados: 1, contatos_criados: 1, erros: [], colunas_ignoradas: [] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function importWith(answer: { ok: boolean; corpo: unknown }, onImported?: () => void) {
  const fetchFalse = vi.fn(async () => ({ ok: answer.ok, json: async () => answer.corpo }));
  vi.stubGlobal("fetch", fetchFalse);
  render(<ImportarLeads funis={[{ id: "funil", name: "Cold Call" } as never]} onImportado={onImported} />);
  fireEvent.click(screen.getByTestId("abrir-importar-leads"));
  const entry = (await screen.findByTestId("arquivo-de-leads")) as HTMLInputElement;
  fireEvent.change(entry, { target: { files: [new File(["nome,telefone\nAna,11999999999"], "leads.csv", { type: "text/csv" })] } });
  await waitFor(() => expect(fetchFalse).toHaveBeenCalledTimes(1));
  return fetchFalse;
}

describe("ImportLeads notifies who imported", () => {
  it("spreadsheet accepted: onImportado is called once", async () => {
    const onImported = vi.fn();
    await importWith({ ok: true, corpo: { data: SUMMARY } }, onImported);
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
  });

  it("spreadsheet refused: no notification", async () => {
    const onImported = vi.fn();
    await importWith({ ok: false, corpo: { error: { message: "não li" } } }, onImported);
    await screen.findByText("não li");
    expect(onImported).not.toHaveBeenCalled();
  });

  it("without the prop (the frame): imports and shows the summary as before", async () => {
    await importWith({ ok: true, corpo: { data: SUMMARY } });
    expect(await screen.findByTestId("resumo-da-importacao")).toBeTruthy();
  });
});
