import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { CustomerServiceForm, type CustomerServiceConfig } from "./_form";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetcher = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ data: {} }) });
});

const inicial: CustomerServiceConfig = {
  mode: "manual",
  max_retries: 5,
  backoff_seconds: 60,
  visibility_mode: "all",
  handoff_return_after_minutes: null,
  conversation_stays_with_attendant: false,
  manual_reply_silence_minutes: null,
};

function renderizar(locale: "pt-BR" | "es") {
  return render(
    createElement(IdiomaProvider, {
      locale,
      children: createElement(CustomerServiceForm, { initial: inicial }),
    }),
  );
}

/** O texto que a opção mostra na tela: título + corpo. */
function textoDaOpcao(valor: string): string {
  return screen.getByTestId(`opcao-visibilidade-${valor}`).textContent ?? "";
}

const MODOS_RESTRITIVOS = ["own_and_unassigned", "own"] as const;

describe("#4381 — mode descriptions explain what is excluded AND what remains visible", () => {
  it("with legacy pt-BR, all three options explain that contacts, companies and people remain visible", () => {
    renderizar("pt-BR");

    expect(textoDaOpcao("all")).toContain("Contacts, companies and people remain visible to the whole company.");
    for (const modo of MODOS_RESTRITIVOS) {
      expect(
        textoDaOpcao(modo),
        `${modo}: o texto tem de dizer que o cadastro de base NÃO é recortado pelo modo`,
      ).toContain("Contacts, companies and people remain visible to the whole company");
    }
  });

  it("with legacy pt-BR, each mode hides only conversations and deals", () => {
    renderizar("pt-BR");

    // O modo estrito continua dizendo o que some (conversa e negócio) e o
    // preço de combiná-lo com distribuição manual.
    const estrito = textoDaOpcao("own");
    expect(estrito).toContain("The agent sees only the conversations and deals routed to them — not even the queue.");
    expect(estrito).toContain("The agent sees only the conversations and deals routed to them — not even the queue.");
    expect(estrito).toContain("rotation");

    // E nenhum modo promete esconder o cadastro: é a mentira que a #4381 mediu.
    for (const modo of ["all", ...MODOS_RESTRITIVOS] as const) {
      expect(
        textoDaOpcao(modo),
        `${modo}: não pode prometer ocultação de contatos que a policy não faz`,
      ).not.toMatch(/contatos?[^.]{0,40}(não vê|não enxerga|esconde|oculta)|contacts?[^.]{0,40}(?:hidden|invisible|not visible)/i);
    }
  });

  it("with legacy es, all three options fall back to the same English visibility promise", () => {
    renderizar("es");

    for (const modo of ["all", ...MODOS_RESTRITIVOS] as const) {
      const texto = textoDaOpcao(modo);
      expect(texto, `${modo} did not fall back to English`).toContain(
        "Contacts, companies and people remain visible to the whole company",
      );
      expect(texto).not.toContain("continuam visíveis");
    }
  });

  it("the text's promise matches the policy: reading contacts is per company, not per mode", () => {
    const pasta = join(__dirname, "..", "..", "..", "..", "supabase", "migrations");
    const comAPolicy = readdirSync(pasta)
      .filter((arquivo) => arquivo.endsWith(".sql"))
      .sort()
      .filter((arquivo) =>
        readFileSync(join(pasta, arquivo), "utf8").includes(
          "create policy tenant_isolation_contacts_read",
        ),
      );
    expect(comAPolicy.length, "nenhuma migration declara a leitura de contacts").toBeGreaterThan(0);

    const ultima = comAPolicy[comAPolicy.length - 1]!;
    const corpo = readFileSync(join(pasta, ultima), "utf8");
    const trecho = corpo.slice(corpo.indexOf("create policy tenant_isolation_contacts_read"));
    const policy = trecho.slice(0, trecho.indexOf(";", trecho.indexOf("for select")) + 1);

    expect(
      policy.includes("visibility_mode"),
      `${ultima}: contacts_select passou a olhar visibility_mode — revise o texto dos modos (#4381)`,
    ).toBe(false);
    expect(policy).toContain("fn_user_org_ids");
  });

  it("positive control: option titles have not changed", () => {
    renderizar("pt-BR");
    expect(screen.getByText("Everyone sees everything")).toBeInTheDocument();
    expect(screen.getByText("Their own, plus the ones that don't have an owner yet")).toBeInTheDocument();
    expect(screen.getByText("Only their own")).toBeInTheDocument();
  });

  it("positive control: choosing each option still saves the same value", async () => {
    renderizar("pt-BR");

    for (const modo of ["own_and_unassigned", "own"] as const) {
      fetcher.mockClear();
      await screen.findByRole("button", { name: "Save" });
      fireEvent.click(screen.getByTestId(`opcao-visibilidade-${modo}`));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
      const corpo = JSON.parse(fetcher.mock.calls[0]![1].body as string) as Record<
        string,
        unknown
      >;
      expect(corpo.visibility_mode, `${modo} não foi salvo`).toBe(modo);
    }
  });
});
