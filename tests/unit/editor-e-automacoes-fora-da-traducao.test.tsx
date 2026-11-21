import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/webhooks/useWebhookSources", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePipelines: () => ({ data: { data: [] } }),
}));

import { ActionForm } from "@/app/app/ai/followups/[id]/_components/forms/ActionForm";
import { CollectForm } from "@/app/app/ai/followups/[id]/_components/forms/CollectForm";
import { MatchReplyForm } from "@/app/app/ai/followups/[id]/_components/forms/MatchReplyForm";
import { NodePalette } from "@/app/app/ai/followups/[id]/_components/NodePalette";
import { ActionConfigForm, defaultActionConfig } from "@/app/app/webhooks/_components/ActionConfigForm";
import type { Idioma } from "@/lib/i18n/idiomas";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { RESOLVEDORES } from "@/lib/variaveis/catalogo";

afterEach(cleanup);

function noIdioma(idioma: Idioma, filho: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <IdiomaProvider locale={idioma}>{filho}</IdiomaProvider>
    </QueryClientProvider>
  );
}

const RESPOSTA = { branches: [{ id: "br_1", label: "Yes", op: "contains", pattern: "sim" }], grace_timeout_ms: 3_600_000 };

describe("a regra de resposta do editor", () => {

  it("em português, como antes", () => {
    render(noIdioma("en", <MatchReplyForm config={RESPOSTA as never} onChange={() => {}} />));
    expect(screen.getByPlaceholderText("text to match")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add rule/ })).toBeTruthy();
    expect(screen.getByLabelText("Rule comparison 1")).toBeTruthy();
  });
});

describe("os rótulos que a tela passava por t() sem serem chave", () => {
  const TEXTO = { mode: "text", body: "Hola" };
  const PERGUNTA = { key: "confirma", label: "Confirma", type: "select", options: ["a", "b"], required: true, permite_correcao: true };


  it("em português, como antes", () => {
    render(noIdioma("en", <ActionForm config={TEXTO as never} onChange={() => {}} />));
    expect(screen.getAllByRole("combobox").map((c) => c.textContent)).toContain("Fixed text");
    cleanup();
    render(noIdioma("en", <CollectForm config={PERGUNTA as never} onChange={() => {}} />));
    expect(screen.getAllByRole("combobox").map((c) => c.textContent)).toContain("Choose from a list");
    cleanup();
    render(noIdioma("en", <NodePalette onAdd={() => {}} />));
    expect(screen.getByTestId("palette-add-internal_task").textContent).toContain("Internal reminder");
  });
});

const ABRIR_SELETOR = { es: "Insertar variable", pt: "Insert variable" } as const;

/** O item da lista: o nome acessível concatena o token e o rótulo do catálogo. */
function itemDoSeletor(token: string, rotulo: string) {
  return screen.getByRole("button", {
    name: (nome) => nome.includes(token) && nome.includes(rotulo),
  });
}

/** O corpo do e-mail guardado em estado: clicar no item tem de mexer no texto. */
function EmailComCorpo() {
  const [acao, setAcao] = useState(() => defaultActionConfig("send_email"));
  return <ActionConfigForm action={acao} onChange={setAcao} />;
}

describe("as ações de uma automação", () => {

  it("em português, como antes", async () => {
    const user = userEvent.setup();
    render(noIdioma("en", <ActionConfigForm action={defaultActionConfig("add_tag")} onChange={() => {}} />));
    expect(screen.getByPlaceholderText("welcome, new-lead")).toBeTruthy();
    cleanup();
    render(noIdioma("en", <EmailComCorpo />));
    await user.click(screen.getByRole("button", { name: ABRIR_SELETOR.pt }));
    expect(itemDoSeletor("{{nome}}", "Contact's name, as it appears on file")).toBeTruthy();
    expect(itemDoSeletor("{{telefone}}", "Contact's phone, as on file")).toBeTruthy();
    // O efeito do botão antigo continua sendo o do seletor: o token entra no corpo.
    await user.click(itemDoSeletor("{{nome}}", "Contact's name, as it appears on file"));
    const corpo = screen
      .getAllByRole("textbox")
      .find((campo) => (campo as HTMLTextAreaElement).value === "{{nome}}");
    expect(corpo).toBeTruthy();
  });

  it("o curinga {{lead.*}} é só dica e não insere (iria literal ao cliente); {{lead.title}}, como o botão antigo, insere", async () => {
    const user = userEvent.setup();
    render(noIdioma("en", <EmailComCorpo />));
    await user.click(screen.getByRole("button", { name: ABRIR_SELETOR.pt }));
    const lista = screen.getByRole("dialog", { name: ABRIR_SELETOR.pt });

    // A dica existe, com o caminho escrito por extenso, e não é botão.
    const dica = within(lista).getByText(/\{\{lead\.nome_do_campo\}\}/);
    expect(dica).toBeTruthy();
    expect(within(lista).queryByRole("button", { name: (nome) => nome.includes("{{lead.*}}") })).toBeNull();
    // Clicar nela não escreve nada no corpo.
    await user.click(dica);
    expect(
      screen.getAllByRole("textbox").some((campo) => (campo as HTMLTextAreaElement).value.includes("lead")),
    ).toBe(false);

    // O título do card continua a um clique, e o token que entra é o que o motor resolve.
    await user.click(itemDoSeletor("{{lead.title}}", "Lead title"));
    const corpo = screen
      .getAllByRole("textbox")
      .find((campo) => (campo as HTMLTextAreaElement).value === "{{lead.title}}");
    expect(corpo).toBeTruthy();
  });

  it("nenhum item inserível do seletor tem `*`, em nenhuma fonte: o token sairia literal", async () => {
    const user = userEvent.setup();
    for (const fonte of RESOLVEDORES) {
      render(noIdioma("en", <SeletorDeVariavel fonte={fonte} onInserir={() => {}} />));
      await user.click(screen.getByRole("button", { name: ABRIR_SELETOR.pt }));
      const lista = screen.getByRole("dialog", { name: ABRIR_SELETOR.pt });
      const itens = within(lista).queryAllByRole("button");
      expect(itens.length, `a lista de ${fonte} abriu vazia`).toBeGreaterThan(0);
      expect(
        itens.map((b) => b.textContent ?? "").filter((texto) => texto.includes("*")),
        `fonte ${fonte}`,
      ).toEqual([]);
      cleanup();
    }
  });
});

describe("a busca do seletor de variável", () => {
  it("digitar sem acento acha o item acentuado, e digitar com acento acha o item sem acento", async () => {
    const user = userEvent.setup();
    render(noIdioma("en", <SeletorDeVariavel fonte="campanha" onInserir={() => {}} />));
    await user.click(screen.getByRole("button", { name: ABRIR_SELETOR.pt }));
    const lista = screen.getByRole("dialog", { name: ABRIR_SELETOR.pt });
    const campo = within(lista).getByRole("textbox");
    const itemDeChave = (chave: string) =>
      within(lista)
        .getAllByRole("button")
        .find((botao) => (botao.textContent ?? "").includes(`{{${chave}}}`));

    // A chave é `saudacao` (sem acento) e nada no rótulo repete esse termo.
    await user.type(campo, "saudacao");
    expect(itemDeChave("saudacao")).toBeTruthy();

    // O INVERSO: acento digitado, chave sem acento.
    await user.clear(campo);
    await user.type(campo, "saudação");
    expect(itemDeChave("saudacao")).toBeTruthy();
  });
});
