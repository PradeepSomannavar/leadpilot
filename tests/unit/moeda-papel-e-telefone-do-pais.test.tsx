import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  org: { currency: "EUR", country: "PT" } as { currency: string | null; country: string | null } | null,
}));

vi.mock(import("@/hooks/auth/AuthProvider"), async (original) => ({
  ...(await original()),

  useActiveOrg: () => h.org as unknown as ActiveOrg | null,
  useMoedaDaOrgAtiva: () => h.org?.currency ?? null,
  usePaisDaOrgAtiva: () => h.org?.country ?? null,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/app/actions/settings/updatePipelineConfig", () => ({ updatePipelineConfig: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/app/app/settings/tenant/pipelines/_stages", () => ({ StagesSection: () => null, ancoraDasEtapas: () => "etapas" }));
vi.mock("@/app/app/settings/tenant/pipelines/_mapping", () => ({
  AgentMappingSection: () => null,
  ancoraDoMapeamento: () => "mapeamento",
}));

import { PipelinesClient, type PipelineRow } from "@/app/app/settings/tenant/pipelines/_client";
import { CadastrarCampo } from "@/app/app/webhooks/_components/CadastrarCampo";
import { PairingOptions } from "@/components/connections/PairingOptions";
import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";
import { CamposObrigatoriosDialog } from "@/components/kanban/CamposObrigatoriosDialog";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { buildInviteEmail } from "@/lib/email/templates/invite";
import { currencyFieldExample, readCurrencyField, withoutCurrency, currencyFieldValue } from "@/lib/leads/campo-de-moeda";
import type { ActiveOrg } from "@/lib/auth/types";

beforeAll(() => {

  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  h.org = { currency: "EUR", country: "PT" };
});


const plan = (s: string | null | undefined) => (s ?? "").replace(/[  ]/g, " ");



describe("1. the currency field follows the organization's currency", () => {
  it("in real, the value and the example come out exactly as before (the `Intl` pt-BR)", () => {
    const before = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
    expect(currencyFieldValue(1250.5, "BRL")).toBe(before.format(1250.5));
    expect(currencyFieldExample("BRL")).toBe(before.format(0));
    expect(readCurrencyField("R$ 1.250,50", "BRL")).toBe(125050);
    expect(readCurrencyField("r$1250,5", "BRL")).toBe(125050);
  });

  it("⭐ in dollars, `$1,300.00` is one thousand three hundred and `$1.30` is one thirty", () => {
    expect(readCurrencyField("$1,300.00", "USD")).toBe(130000);
    expect(readCurrencyField("1,300", "USD")).toBe(130000);
    expect(readCurrencyField("$1.30", "USD")).toBe(130);
  });

  it("in euro, writes the amount in euro and reads what you type, with or without the symbol", () => {
    expect(plan(currencyFieldValue(1250.5, "EUR"))).toContain("€");
    expect(plan(currencyFieldValue(1250.5, "EUR"))).not.toContain("R$");
    expect(readCurrencyField("1 300,25 €", "EUR")).toBe(130025);
    expect(readCurrencyField("EUR 12", "EUR")).toBe(1200);
    expect(readCurrencyField("12abc", "EUR")).toBeNull();
    expect(withoutCurrency(" € ", "EUR")).toBe("");
  });

  it("in the field editor, in a euro organization: example, value and reading in euro", () => {
    const mudancas: Array<Record<string, unknown>> = [];
    const fields = [{ key: "orcamento", label: "Budget", type: "currency" as const }];
    const { rerender } = render(<CustomFieldsEditor fields={fields} value={{}} onChange={(v) => mudancas.push(v)} mode="lead" />);
    const field = screen.getByLabelText("Budget") as HTMLInputElement;
    expect(plan(field.placeholder)).toBe(plan(currencyFieldExample("EUR")));
    expect(field.placeholder).not.toContain("R$");

    fireEvent.change(field, { target: { value: "1 300,25 €" } });
    fireEvent.blur(field);
    expect(mudancas.at(-1)).toEqual({ orcamento: 1300.25 });

    rerender(<CustomFieldsEditor fields={fields} value={{ orcamento: 1250.5 }} onChange={(v) => mudancas.push(v)} mode="lead" />);
    expect(plan((screen.getByLabelText("Budget") as HTMLInputElement).value)).toBe(plan(currencyFieldValue(1250.5, "EUR")));
  });

  it("In the editor, only the symbol erases the field, and text that is not a number does not record anything", () => {
    const mudancas: Array<Record<string, unknown>> = [];
    const fields = [{ key: "orcamento", label: "Budget", type: "currency" as const }];
    render(<CustomFieldsEditor fields={fields} value={{ orcamento: 10 }} onChange={(v) => mudancas.push(v)} mode="lead" />);
    const field = screen.getByLabelText("Budget");
    fireEvent.change(field, { target: { value: "abc" } });
    fireEvent.blur(field);
    expect(mudancas).toEqual([]);
    fireEvent.change(field, { target: { value: "€" } });
    fireEvent.blur(field);
    expect(mudancas.at(-1)).toEqual({ orcamento: null });
  });

  it("in the mandatory fields dialog, in euros: the example and the value that goes into the funnel", () => {
    const confirmed: Array<{ customFields: Record<string, unknown> }> = [];
    render(
      <CamposObrigatoriosDialog
        open
        onOpenChange={() => {}}
        recusa={{ args: {} as never, faltando: [{ chave: "orcamento", rotulo: "Budget", tipo: "currency" }] }}
        onConfirmar={(v) => confirmed.push(v)}
      />,
    );
    const exemplo = plan(currencyFieldExample("EUR", 1250));
    const field = screen.getByPlaceholderText((_, el) => plan(el?.getAttribute("placeholder")) === exemplo);
    fireEvent.change(field, { target: { value: "1 300,25 €" } });
    fireEvent.click(screen.getByRole("button", { name: "Move now" }));
    expect(confirmed).toEqual([{ customFields: { orcamento: 1300.25 } }]);
  });

  it("in Settings › Funnels, the type says the organization's currency — and in real, the « Currency (BRL) » from before", () => {
    const pipeline = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Sales",
      slug: "vendas",
      vocabulary: {},
      settings: { fields: [{ key: "orcamento", label: "Budget", type: "currency" }] },
    } as unknown as PipelineRow;

    const openEditor = () =>
      fireEvent.click(screen.getByRole("button", { name: "Edit this pipeline's vocabulary and fields" }));
    const { unmount } = render(<PipelinesClient pipelines={[pipeline]} podeEditarConfig />);
    openEditor();
    expect(screen.getAllByText("Currency (EUR)").length).toBeGreaterThan(0);
    expect(screen.queryByText(/BRL/)).toBeNull();
    unmount();

    h.org = { currency: "BRL", country: null };
    render(<PipelinesClient pipelines={[pipeline]} podeEditarConfig />);
    openEditor();
    expect(screen.getAllByText("Currency (BRL)").length).toBeGreaterThan(0);
  });

  it("When registering a field coming from capture, the currency type is that of the organization", () => {
    render(<CadastrarCampo chave="orcamento" valor={1250} tipoInicial="currency" cadastrar={async () => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Add as a lead field" }));
    expect(screen.getAllByText("Currency (EUR)").length).toBeGreaterThan(0);
    expect(screen.queryByText("Currency (BRL)")).toBeNull();
  });
});



describe("2. the team invite says the role by name", () => {
  const BRAND = { nome: "Vendas Turbo", logoUrl: null, accent: "#2f6f4e", accentFg: "#ffffff", origens: { nome: "banco", cor: "banco" } } as const;

  it("« Attendee », not « agent » — in HTML and text", () => {
    const { html, text } = buildInviteEmail({
      inviterName: "Ana",
      orgName: "Clínica Bem Viver",
      acceptUrl: "https://x/y",
      role: "agent",
      expiresAt: new Date("2026-10-28T12:00:00.000Z"),
      marca: BRAND,
    });
    expect(html).toContain("<strong>Agent</strong>");
    expect(html).not.toContain(">agent<");
    expect(text.split("\n")[0]).toBe("You've been invited to Clínica Bem Viver as Agent on Vendas Turbo.");
  });

  it("unknown paper keeps appearing in the code: it never disappears", () => {
    const { html } = buildInviteEmail({
      inviterName: "Ana",
      orgName: "Clínica Bem Viver",
      acceptUrl: "https://x/y",
      role: "papel-novo",
      expiresAt: new Date("2026-10-28T12:00:00.000Z"),
      marca: BRAND,
    });
    expect(html).toContain("<strong>papel-novo</strong>");
  });
});



function Exemplo() {
  return <span data-testid="exemplo">{useTelefoneExemplo()}</span>;
}

describe("3. the telephone example is from the organization's country", () => {
  it("Portugal, and Brazil when the organization does not say the country", () => {
    const { unmount } = render(<Exemplo />);
    expect(screen.getByTestId("exemplo").textContent).toBe("+351912345678");
    unmount();
    h.org = { currency: "BRL", country: null };
    render(<Exemplo />);
    expect(screen.getByTestId("exemplo").textContent).toBe("+5511999998888");
  });

  it("pairing by code uses the example that the page delivers — onboarding, which does not have the provider", () => {
    h.org = null;
    render(<PairingOptions sessionId="s1" qr={null} telefoneExemplo="+351912345678" />);
    fireEvent.click(screen.getByRole("button", { name: "Connect by code" }));
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe("+351912345678");
  });

  it("no screen writes an example phone in hard", () => {
    const ROOT = join(__dirname, "..", "..");

    const EXCEPTIONS: Record<string, string> = {};
    const achados: string[] = [];
    const visit = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) visit(path);
        else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
          const rel = relative(ROOT, path).split(sep).join("/");
          if (EXCEPTIONS[rel]) continue;
          readFileSync(path, "utf8")
            .split("\n")
            .forEach((row, i) => {
              const phone = /placeholder=\{?["'`]\+\d/.test(row) || /placeholder=\{?["'`]55\d{8,}/.test(row);
              if (phone) achados.push(`${rel}:${i + 1} → ${row.trim().slice(0, 80)}`);
            });
        }
      }
    };
    for (const area of ["app", "components"]) visit(join(ROOT, area));
    expect(achados, "telefone de exemplo em duro: use `useTelefoneExemplo()` (ou o `perfil.telefoneExemplo`)").toEqual([]);
  });
});
