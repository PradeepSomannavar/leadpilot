import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { SourceRow } from "@/hooks/ai/useKnowledgeSources";

import { KnowledgeSourceCard } from "./KnowledgeSourceCard";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={typeof href === "string" ? href : ""} {...(rest as object)}>
      {children as never}
    </a>
  ),
}));

const SOURCE = "66666666-6666-4666-8666-666666666666";

const MATERIAL: SourceRow = {
  id: SOURCE,
  agent_id: null,
  organization_id: "22222222-2222-4222-8222-222222222222",
  source_type: "documento",
  name: "Exchange policy",
  status: "ready",
  last_index_status: "success",
  last_index_error: null,
  last_indexed_at: "2026-10-21T12:00:00.000Z",
  chunks_count: 3,
  is_active: true,
  source_metadata: {},
  active_kb_version_id: "77777777-7777-4777-8777-777777777777",
  created_at: "2026-10-20T12:00:00.000Z",
  updated_at: "2026-10-21T12:00:00.000Z",
};

function mount(href?: string) {
  return render(
    <IdiomaProvider locale="pt-BR">
      <KnowledgeSourceCard
        source={MATERIAL}
        usadoPor={[]}
        href={href}
        onReindex={vi.fn()}
        onArquivar={vi.fn()}
        onMudou={vi.fn()}
      />
    </IdiomaProvider>,
  );
}

describe("Open material from its card (#3059)", () => {
  it("With an address, the reading action links to the material page", () => {
    mount("/app/ai/knowledge/sources/" + SOURCE);

    const open = screen.getByTestId(`material-abrir-${SOURCE}`);
    expect(open.getAttribute("href")).toBe(`/app/ai/knowledge/sources/${SOURCE}`);
    expect(open.textContent).toContain("Read the material");
    expect(screen.getByTestId(`material-abrir-nome-${SOURCE}`).getAttribute("href")).toBe(
      `/app/ai/knowledge/sources/${SOURCE}`,
    );
  });

  it("Without an address, the card does not offer the action", () => {
    mount();

    expect(screen.queryByTestId(`material-abrir-${SOURCE}`)).toBeNull();
    expect(screen.getByText("Exchange policy")).toBeTruthy();
  });
});
