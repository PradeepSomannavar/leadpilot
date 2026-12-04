// @vitest-environment jsdom
import { createElement as h } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: unknown }) => h("div", null, children as never),
  Droppable: ({ children }: { children: (p: unknown, s: unknown) => unknown }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, {}) as never,
  Draggable: ({ children }: { children: (p: unknown, s: unknown) => unknown }) =>
    children(
      { innerRef: () => {}, draggableProps: {}, dragHandleProps: {} },
      { isDragging: false },
    ) as never,
}));
vi.mock("@/components/kanban/KanbanCardActions", () => ({ KanbanCardActions: () => null }));

import {
  MAX_ARQUIVOS_NO_CARD,
  anexarAnexosAosNegocios,
  caminhoDaMidiaDoAnexo,
  type AnexosDoCampoNoCard,
  type LinhaDoAnexoNoQuadro,
} from "@/lib/kanban/anexos-no-card";
import { camposDeArquivoDoNegocio } from "@/lib/leads/campos-do-funil";
import { ArquivosNoCard } from "@/components/kanban/ArquivosNoCard";
import { KanbanCard } from "@/components/kanban/KanbanCard";
import type { CardInput } from "@/lib/kanban/card-state";
import type { Lead } from "@/lib/types/leads";

const ROOT = process.cwd();
const source = (file: string) => readFileSync(join(ROOT, file), "utf8");


function first<T>(list: readonly T[]): T {
  const item = list[0];
  if (item === undefined) throw new Error("esperava ao menos um item na lista");
  return item;
}

afterEach(cleanup);

const DEAL = "aaaaaaaa-1111-4111-8111-111111111111";
const NEIGHBOR = "bbbbbbbb-2222-4222-8222-222222222222";
const ATTACHMENT_1 = "cccccccc-3333-4333-8333-333333333333";
const ATTACHMENT_2 = "dddddddd-4444-4444-8444-444444444444";


const FIELD_DOCUMENT = { key: "documentos", label: "Documentos", type: "file" as const };

function deals(...ids: string[]): Lead[] {
  return ids.map(
    (id) =>
      ({
        id,
        title: `Negócio ${id.slice(0, 4)}`,
        custom_fields: {},
        tags: [],
      }) as unknown as Lead,
  );
}

function attachment(over: Partial<LinhaDoAnexoNoQuadro> = {}): LinhaDoAnexoNoQuadro {
  return {
    lead_id: DEAL,
    field_key: "documentos",
    id: ATTACHMENT_1,
    file_name: "contrato.pdf",
    mime_type: "application/pdf",
    file_size: 1234,
    created_at: "2026-10-22T10:00:00Z",
    ...over,
  };
}


function blockOf(lead: Lead): AnexosDoCampoNoCard {
  return first(lead.anexos ?? []);
}

describe("camposDeArquivoDoNegocio", () => {
  it("isolates type `file` from BUSINESS scope — contact file and text are left out", () => {
    const fields = camposDeArquivoDoNegocio({
      fields: [
        FIELD_DOCUMENT,
        { key: "doc_do_contato", label: "RG", type: "file", escopo: "contato" },
        { key: "observacao", label: "Note", type: "text" },
      ],
    });

    expect(fields.map((c) => c.key)).toEqual(["documentos"]);
  });

  it("funnel without file field returns empty list", () => {
    expect(
      camposDeArquivoDoNegocio({ fields: [{ key: "obs", label: "Obs", type: "text" }] }),
    ).toEqual([]);
    expect(camposDeArquivoDoNegocio(null)).toEqual([]);
  });
});

describe("anexarAnexosAosNegocios", () => {
  it("⭐ two PDFs in the same field become ONE block with total 2 and both media paths", () => {
    const lead = first(
      anexarAnexosAosNegocios(
        deals(DEAL),
        [
          attachment(),
          attachment({ id: ATTACHMENT_2, file_name: "voucher.pdf", created_at: "2026-10-22T11:00:00Z" }),
        ],
        [FIELD_DOCUMENT],
      ),
    );

    expect(lead.anexos).toHaveLength(1);
    const block = blockOf(lead);
    expect(block.campo).toBe("documentos");
    expect(block.rotulo).toBe("Documentos");
    expect(block.total).toBe(2);
    expect(block.arquivos.map((a) => a.nome)).toEqual(["contrato.pdf", "voucher.pdf"]);
    expect(block.arquivos.map((a) => a.href)).toEqual([
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_1),
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_2),
    ]);
    expect(first(block.arquivos).href).toBe(
      `/api/v1/leads/${DEAL}/attachments/${ATTACHMENT_1}/media`,
    );
  });

  it("⭐ field declared and EMPTY appears as such: total 0 and no files", () => {
    const lead = first(anexarAnexosAosNegocios(deals(DEAL), [], [FIELD_DOCUMENT]));

    expect(lead.anexos).toEqual([
      { campo: "documentos", rotulo: "Documentos", total: 0, arquivos: [] },
    ]);
  });

  it("CONTROL — funnel without field `file`: the deal passes INTACT (same object, without block)", () => {
    const original = first(deals(DEAL));

    const lead = first(
      anexarAnexosAosNegocios(
        [original],
        [attachment()],
        [{ key: "observacao", label: "Note", type: "text" as const }],
      ),
    );

    expect(lead).toBe(original);
    expect(lead.anexos).toBeUndefined();
  });

  it("field attachment that the funnel does NOT declare does not become a block — the card does not create a field", () => {
    const lead = first(
      anexarAnexosAosNegocios(
        deals(DEAL),
        [attachment({ field_key: "campo_que_sumiu_do_funil" })],
        [FIELD_DOCUMENT],
      ),
    );

    expect(lead.anexos).toEqual([
      { campo: "documentos", rotulo: "Documentos", total: 0, arquivos: [] },
    ]);
  });

  it("attachment to ANOTHER business does not contaminate this block", () => {
    const leads = anexarAnexosAosNegocios(
      deals(DEAL, NEIGHBOR),
      [attachment(), attachment({ lead_id: NEIGHBOR, id: ATTACHMENT_2, file_name: "do-vizinho.pdf" })],
      [FIELD_DOCUMENT],
    );

    expect(blockOf(first(leads)).arquivos.map((a) => a.nome)).toEqual(["contrato.pdf"]);
    expect(blockOf(leads[1] ?? first(deals(NEIGHBOR))).arquivos.map((a) => a.nome)).toEqual([
      "do-vizinho.pdf",
    ]);
  });

  it("above the ceiling the card shows the first ones and the real TOTAL (nothing is hidden in the count)", () => {
    const rows = Array.from({ length: MAX_ARQUIVOS_NO_CARD + 2 }, (_, i) =>
      attachment({
        id: `eeeeeeee-5555-4555-8555-55555555555${i}`,
        file_name: `doc-${i}.pdf`,
        created_at: `2026-10-22T1${i}:00:00Z`,
      }),
    );

    const block = blockOf(first(anexarAnexosAosNegocios(deals(DEAL), rows, [FIELD_DOCUMENT])));

    expect(block.total).toBe(MAX_ARQUIVOS_NO_CARD + 2);
    expect(block.arquivos).toHaveLength(MAX_ARQUIVOS_NO_CARD);
    expect(first(block.arquivos).nome).toBe("doc-0.pdf");
  });
});

describe("ArquivosNoCard", () => {
  it("⭐ shows the two PDFs with the count, and clicking on one of them opens the FILE (not the dossier)", () => {
    const openDossier = vi.fn();
    const lead = first(
      anexarAnexosAosNegocios(
        deals(DEAL),
        [attachment(), attachment({ id: ATTACHMENT_2, file_name: "voucher.pdf" })],
        [FIELD_DOCUMENT],
      ),
    );

    render(h("div", { onClick: openDossier }, h(ArquivosNoCard, { lead })));

    expect(screen.getByTestId("arquivos-no-card")).toHaveTextContent("Documentos");
    expect(screen.getByTestId("arquivos-do-campo-documentos")).toHaveTextContent("2");

    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_1),
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_2),
    ]);
    const firstLink = first(links);
    expect(firstLink).toHaveAttribute("target", "_blank");
    expect(firstLink).toHaveAttribute("rel", expect.stringContaining("noopener"));

    fireEvent.click(links[1] ?? firstLink);
    expect(openDossier).not.toHaveBeenCalled();
  });

  it("⭐ empty field appears as such, with the funnel label, and does not break the card", () => {
    const lead = first(anexarAnexosAosNegocios(deals(DEAL), [], [FIELD_DOCUMENT]));

    render(h(ArquivosNoCard, { lead }));

    expect(screen.getByTestId("arquivos-do-campo-documentos")).toHaveTextContent("0");
    expect(screen.getByText("No files attached")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("CONTROL — lead without declared file field does not draw any blocks", () => {
    const { container } = render(h(ArquivosNoCard, { lead: first(deals(DEAL)) }));

    expect(container).toBeEmptyDOMElement();
  });

  it("removed one of the two, the other remains clickable and the count drops", () => {

    const lead = first(
      anexarAnexosAosNegocios(
        deals(DEAL),
        [attachment({ id: ATTACHMENT_2, file_name: "voucher.pdf" })],
        [FIELD_DOCUMENT],
      ),
    );

    render(h(ArquivosNoCard, { lead }));

    expect(screen.getByTestId("arquivos-do-campo-documentos")).toHaveTextContent("1");
    expect(screen.queryByText("contrato.pdf")).toBeNull();
    expect(screen.getByRole("link", { name: "Open file: voucher.pdf" })).toHaveAttribute(
      "href",
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_2),
    );
  });
});


function cardOfBoard(id: string): CardInput {
  return {
    id,
    title: "Negócio do documento",
    valueCents: null,
    currency: null,
    owner: { kind: null, name: null, agentVersion: null },
    stageName: "Negociação",
    hoursInStage: null,
    isCooling: false,
    tags: [],
  };
}

describe("KanbanCard — the entire board card", () => {
  it("⭐ the card draws the lead FUNNIL file block, with the two PDFs", () => {
    const lead = first(
      anexarAnexosAosNegocios(
        deals(DEAL),
        [attachment(), attachment({ id: ATTACHMENT_2, file_name: "voucher.pdf" })],
        [FIELD_DOCUMENT],
      ),
    );

    render(h(KanbanCard, { card: cardOfBoard(DEAL), lead, index: 0, pipelineId: "p-1" }));

    expect(screen.getByTestId("arquivos-do-campo-documentos")).toHaveTextContent("2");
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain(
      caminhoDaMidiaDoAnexo(DEAL, ATTACHMENT_2),
    );
  });

  it("CONTROL — business card whose funnel does not declare field `file` is left without the block", () => {
    render(
      h(KanbanCard, {
        card: cardOfBoard(DEAL),
        lead: first(deals(DEAL)),
        index: 0,
        pipelineId: "p-1",
      }),
    );

    expect(screen.queryByTestId("arquivos-no-card")).toBeNull();
  });
});

describe("wiring — the frame card reads the attachment that the route attached", () => {
  it("KanbanCard draws the ArquivosNoCard with the board lead", () => {
    const card = source("components/kanban/KanbanCard.tsx");

    expect(card, "o card não importa o bloco de arquivos").toMatch(
      /import\s*\{\s*ArquivosNoCard\s*\}\s*from\s*"\.\/ArquivosNoCard"/,
    );
    expect(card, "o card não renderiza o bloco de arquivos").toMatch(
      /<ArquivosNoCard\s+lead=\{lead\}/,
    );
  });

  it("the board route attaches the attachments in its own step, a single read", () => {
    const route = source("app/api/v1/pipelines/[id]/board/route.ts");

    expect(route, "a rota não importa a regra do card").toMatch(
      /from\s*"@\/lib\/kanban\/anexos-no-card"/,
    );
    expect(route, "a rota não chama withAnexos").toMatch(/(?:leadsComAnexos|dealsWithAttachments)\s*=\s*await (?:withAnexos|withAttachments)\(/);
    expect(route, "o resultado de withAnexos não chega à resposta").toMatch(
      /(?:withConversas|withConversations)\(\s*supabase,\s*\(pipeline as Pipeline\)\.organization_id,\s*(?:leadsComAnexos|dealsWithAttachments)\.leads,?\s*\)/,
    );
    expect(route, "a leitura não é em lotes").toMatch(/crm_lead_attachments/);
    expect(route, "a leitura não filtra pela organização da sessão").toMatch(
      /\.eq\("organization_id", organizationId\)/,
    );
  });

  it("CONTROL — attachment listing continues to serve media through the SAME port", () => {
    const route = source("app/api/v1/leads/[id]/attachments/route.ts");

    expect(route, "a listagem deixou de apontar para a rota de mídia").toMatch(
      /url:\s*`\/api\/v1\/leads\/\$\{leadId\}\/attachments\/\$\{row\.id\}\/media`/,
    );


    expect(caminhoDaMidiaDoAnexo("lead-1", "anexo-1")).toBe(
      "/api/v1/leads/lead-1/attachments/anexo-1/media",
    );
  });
});
