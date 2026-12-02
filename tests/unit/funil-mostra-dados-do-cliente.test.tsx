import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useContact = vi.hoisted(() => vi.fn());
const useContactsRelacionados = vi.hoisted(() => vi.fn());
const addParticipant = vi.hoisted(() => vi.fn());
const removeParticipant = vi.hoisted(() => vi.fn());
const useContactList = vi.hoisted(() => vi.fn());
const mutateAsync = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/contacts/useContact", () => ({ useContact }));
vi.mock("@/hooks/contacts/useContactList", () => ({ useContactList }));
vi.mock("@/hooks/leads/useContatosRelacionados", () => ({ useContatosRelacionados: useContactsRelacionados }));
vi.mock("@/hooks/leads/useParticipantesDoNegocio", () => ({
  useAdicionarParticipante: () => ({ mutateAsync: addParticipant, isPending: false }),
  useRemoverParticipante: () => ({ mutate: removeParticipant, isPending: false }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutateAsync, isPending: false }),
}));
vi.mock("@/hooks/kanban/useBoard", () => ({
  chaveDoQuadro: (pipelineId: string | null) => ["kanban-board", pipelineId],
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ContatoDoNegocio } from "@/components/kanban/ContatoDoNegocio";
import { ContatoNoCard } from "@/components/kanban/ContatoNoCard";

const ROOT = process.cwd();
const source = (file: string) => readFileSync(join(ROOT, file), "utf8");

function withQuery(ui: ReactNode, customer = new QueryClient()) {
  return { cliente: customer, ...render(<QueryClientProvider client={customer}>{ui}</QueryClientProvider>) };
}

const CONTACT = {
  id: "c-1",
  name: "Ana Souza",
  display_name: null,
  email: "ana@exemplo.com",
  phone_number: "+5511999998888",
  updated_at: "2026-09-19T10:00:00Z",
  custom_fields: { cor_favorita: "azul", link_instagram: "instagram.com/loja" } as Record<string, unknown>,
};


const OTHER = {
  id: "c-2",
  name: "João Souza",
  display_name: null,
  email: null,
  phone_number: null,
  updated_at: "2026-09-19T10:00:00Z",
  custom_fields: {} as Record<string, unknown>,
};

beforeEach(() => {
  vi.clearAllMocks();
  useContact.mockReturnValue({ data: { data: CONTACT }, isLoading: false, isError: false });
  mutateAsync.mockResolvedValue({ data: CONTACT });


  useContactsRelacionados.mockReturnValue({ data: { data: [] }, isLoading: false, isError: false });
  useContactList.mockReturnValue({ data: { pages: [{ data: [OTHER] }] }, isLoading: false });
  addParticipant.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

describe("ContatoNoCard", () => {
  it("does not render anything when the business has no contact details", () => {
    const { container } = render(<ContatoNoCard lead={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("⭐ shows telephone, email and a link per network, opening in another tab", () => {
    render(
      <ContatoNoCard
        lead={{
          contact_phone: "+5511999998888",
          contact_email: "ana@exemplo.com",
          contact_links: [
            { tipo: "instagram", href: "https://www.instagram.com/loja" },
            { tipo: "google_meu_negocio", href: "https://maps.app.goo.gl/x" },
          ],
        }}
      />,
    );

    expect(screen.getByText("+5511999998888")).toBeInTheDocument();
    expect(screen.getByText("ana@exemplo.com")).toBeInTheDocument();

    const instagram = screen.getByRole("link", { name: "Open Instagram" });
    expect(instagram).toHaveAttribute("href", "https://www.instagram.com/loja");
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(instagram).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByRole("link", { name: "Open Google Business Profile" })).toHaveAttribute(
      "href",
      "https://maps.app.goo.gl/x",
    );
  });

  it("⭐ only renders link http(s) — javascript: if it reaches the outside it does not become clickable", () => {
    render(
      <ContatoNoCard
        lead={{
          contact_links: [
            { tipo: "site", href: "javascript:alert(1)" },
            { tipo: "instagram", href: "https://www.instagram.com/loja" },
          ],
        }}
      />,
    );

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://www.instagram.com/loja");
  });

  it("⭐ clicking on a link DOES NOT open the dossier (the entire card has onClick)", () => {
    const openDossier = vi.fn();
    render(
      <div onClick={openDossier}>
        <ContatoNoCard
          lead={{ contact_links: [{ tipo: "site", href: "https://exemplo.com.br/" }] }}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("link", { name: "Open Website" }));

    expect(openDossier).not.toHaveBeenCalled();
  });
});

describe("ContatoDoNegocio — the dossier tabs", () => {
  it("business without linked contact notifies you, without consulting anything", () => {
    withQuery(<ContatoDoNegocio contactId={null} pipelineId="p-1" />);

    expect(screen.getByText("This deal has no linked contact.")).toBeInTheDocument();
    expect(useContact).not.toHaveBeenCalled();
  });

  it("Data tab: name, telephone number with WhatsApp shortcut, email and complete file", () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);

    expect(screen.getByText("Ana Souza")).toBeInTheDocument();
    expect(screen.getByText("+5511999998888")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/5511999998888",
    );
    expect(screen.getByRole("link", { name: "ana@exemplo.com" })).toHaveAttribute(
      "href",
      "mailto:ana@exemplo.com",
    );
    expect(screen.getByRole("link", { name: "View full contact record" })).toHaveAttribute(
      "href",
      "/app/contacts/c-1",
    );
  });

  function openTabOfLinks() {
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Links" }), { button: 0 });
    return screen.getByTestId("formulario-de-links");
  }

  it("Links tab: is filled with what is recorded in the contact", () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);
    const formLocal = openTabOfLinks();

    expect(within(formLocal).getByLabelText("Instagram")).toHaveValue("instagram.com/loja");
    expect(within(formLocal).getByLabelText("Website")).toHaveValue("");

    expect(within(formLocal).getByLabelText("Google Business Profile")).toBeInTheDocument();
    expect(within(formLocal).getByLabelText("Other")).toBeInTheDocument();
  });

  it("⭐ save send the COMPLETE custom_fields and reread the funnel table", async () => {
    const { cliente: customer } = withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);
    const invalidar = vi.spyOn(customer, "invalidateQueries");
    const formLocal = openTabOfLinks();

    fireEvent.change(within(formLocal).getByLabelText("Website"), {
      target: { value: "exemplo.com.br" },
    });
    fireEvent.click(within(formLocal).getByRole("button", { name: "Save links" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      custom_fields: {
        cor_favorita: "azul",
        link_instagram: "instagram.com/loja",
        link_site: "exemplo.com.br",
      },
    });
    await waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["kanban-board", "p-1"] }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Links saved."));
  });

  it("Deleting text from a link removes the key, instead of writing empty string", async () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);
    const formLocal = openTabOfLinks();

    fireEvent.change(within(formLocal).getByLabelText("Instagram"), { target: { value: "" } });
    fireEvent.click(within(formLocal).getByRole("button", { name: "Save links" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({ custom_fields: { cor_favorita: "azul" } });
  });

  it("⭐ invalid address blocks saving and marks the field", async () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);
    const formLocal = openTabOfLinks();

    fireEvent.change(within(formLocal).getByLabelText("Website"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(within(formLocal).getByRole("button", { name: "Save links" }));

    expect(await within(formLocal).findByText("Invalid address.")).toBeInTheDocument();
    expect(within(formLocal).getByLabelText("Website")).toHaveAttribute("aria-invalid", "true");
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it("while the contact charges, it shows the charging status", () => {
    useContact.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("failure to load contact is spoken, not silenced", () => {
    useContact.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);

    expect(screen.getByText("Couldn't load the contact.")).toBeInTheDocument();
  });
});

describe("ContatoDoNegocio — the writer of related people (to #3083 F1)", () => {
  it("⭐ empty list DOES NOT disappear: it says it is empty and offers the control to add", () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" leadId="l-1" />);

    expect(screen.getByTestId("pessoas-relacionadas")).toBeInTheDocument();
    expect(screen.getByText("No related people yet.")).toBeInTheDocument();
    expect(screen.getByTestId("adicionar-participante")).toBeInTheDocument();
  });

  it("without the business anchor, the entire block doesn't render — and no one queries anything", () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" />);

    expect(useContactsRelacionados).toHaveBeenCalledWith(null);
    expect(screen.queryByTestId("pessoas-relacionadas")).toBeNull();
    expect(screen.queryByTestId("adicionar-participante")).toBeNull();

    expect(useContactList).not.toHaveBeenCalled();
  });

  it("⭐ add sends the POST with the typed paper and rereads the list", async () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" leadId="l-1" />);



    expect(screen.queryByTestId("formulario-de-participante")).toBeNull();
    fireEvent.click(screen.getByTestId("adicionar-participante"));

    const form = screen.getByTestId("formulario-de-participante");
    expect(within(form).getByText("João Souza")).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Role"), { target: { value: "Pagante" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(addParticipant).toHaveBeenCalledWith({ contact_id: "c-2", papel: "Pagante" }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Participant added."));

    await waitFor(() => expect(screen.queryByTestId("formulario-de-participante")).toBeNull());
  });

  it("blank paper goes as null — the server cleans the paper without removing the person", async () => {
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" leadId="l-1" />);
    fireEvent.click(screen.getByTestId("adicionar-participante"));
    const form = screen.getByTestId("formulario-de-participante");

    fireEvent.click(within(form).getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(addParticipant).toHaveBeenCalledWith({ contact_id: "c-2", papel: null }),
    );
  });

  it("⭐ remove sends the DELETE of the contact on that line", () => {
    useContactsRelacionados.mockReturnValue({
      data: {
        data: [{ contact_id: "c-2", nome: "João Souza", papel: "Pagante", anonimizado: false }],
      },
      isLoading: false,
      isError: false,
    });
    withQuery(<ContatoDoNegocio contactId="c-1" pipelineId="p-1" leadId="l-1" />);

    expect(screen.getByText("João Souza")).toBeInTheDocument();
    expect(screen.getByText("(Pagante)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove João Souza" }));

    expect(removeParticipant).toHaveBeenCalledWith(
      "c-2",
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );


    expect(toast.success).not.toHaveBeenCalled();
    const [, options] = removeParticipant.mock.calls[0] ?? [];
    options?.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Participant removed.");
  });
});

describe("the wiring — whoever uses the rule calls it", () => {
  it("⭐ the route reads the contact data in the SAME query as the markers and applies it to the leads", () => {
    const route = source("app/api/v1/pipelines/[id]/board/route.ts");
    const start = route.search(/async function (?:withMarcadoresDoContato|withContactMarkers)\b/);
    const end = route.indexOf("async function withNextActions");
    expect(start, "a etapa dos marcadores sumiu da rota").toBeGreaterThan(-1);
    const stage = route.slice(start, end);

    expect(stage, "a consulta não traz telefone, e-mail e custom_fields").toMatch(
      /\.select\(\s*"id, tags, phone_number, email, custom_fields, is_anonymized"\s*\)/,
    );
    expect(stage, "anexarDadosDoContato não é chamada na etapa").toMatch(
      /anexarDadosDoContato\(\s*(?:leadsDoQuadro|boardDeals),\s*(?:linhas|rows)\s*\)/,
    );


    expect(route).toMatch(/leads:\s*(?:leadsComMarcadores|dealsWithMarkers)\.leads/);
  });

  it("the card and dossier render the new components", () => {
    expect(source("components/kanban/KanbanCard.tsx")).toMatch(/<ContatoNoCard\s+lead=\{lead\}/);
    expect(source("components/kanban/LeadDossier.tsx")).toMatch(
      /<ContatoDoNegocio\s+contactId=\{lead\.contact_id\}\s+pipelineId=\{pipelineId\}/,
    );
  });
});
