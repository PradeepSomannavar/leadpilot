import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ActionForm } from "./ActionForm";

type Query<T> = { data?: T; isLoading: boolean; isError: boolean; isSuccess: boolean };
const ready = <T,>(data: T): Query<T> => ({ data, isLoading: false, isError: false, isSuccess: true });

const ACCOUNT = "22222222-2222-4222-8222-222222222222";
const DE_FORA = "33333333-3333-4333-8333-333333333333";
const WARNING = "The template that was here isn't available in this account. Choose a template for this step.";

let approvedTexts: Query<{ id: string; title: string }[]> = ready([{ id: ACCOUNT, title: "Boas-vindas" }]);
let approved: Query<{ id: string; name: string; language: string; texto: string }[]> = ready([]);
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  // Without a group (#3245): the toolbar and slash menu are the pre-group versions.
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => approvedTexts }));
vi.mock("@/hooks/followup/useModelosAprovadosDoFluxo", () => ({ useModelosAprovadosDoFluxo: () => approved }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const renderizar = (templateId: string) =>
  render(<ActionForm config={{ mode: "template", template_id: templateId }} onChange={() => {}} />);

describe("ActionForm — template that does not exist in this account", () => {
  it("shows the placeholder and the warning instead of a blank selector", () => {
    approvedTexts = ready([{ id: ACCOUNT, title: "Boas-vindas" }]);
    approved = ready([]);
    renderizar(DE_FORA);
    expect(screen.getByRole("alert").textContent).toBe(WARNING);
    expect(screen.getByRole("combobox", { name: "Message template" }).textContent).toBe("Choose a template");
  });

  it("template from this account: no warning, and the name in the selector", () => {
    approvedTexts = ready([{ id: ACCOUNT, title: "Boas-vindas" }]);
    approved = ready([]);
    renderizar(ACCOUNT);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Message template" }).textContent).toBe("Boas-vindas");
  });

  it("a failed list does not prove absence: no warning", () => {
    approvedTexts = { data: undefined, isLoading: false, isError: true, isSuccess: false };
    approved = ready([{ id: ACCOUNT, name: "ola", language: "pt_BR", texto: "Olá" }]);
    renderizar(DE_FORA);
    expect(screen.queryByText(WARNING)).toBeNull();
  });
});
