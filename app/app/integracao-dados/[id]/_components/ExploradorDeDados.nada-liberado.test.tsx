import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { ExploradorDeDados } from "./ExploradorDeDados";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/external-db/useCatalogoExterno", () => ({
  useCatalogoExterno: () => ({ data: [], isLoading: false, isError: false, isSuccess: true }),
}));
vi.mock("@/hooks/external-db/useDadosExternos", () => ({
  useDadosExternos: () => ({ data: undefined, isLoading: false, isError: false }),
}));

const NADA_LIBERADO =
  "No table allowed yet. Check above, in “What the assistant can see”, the ones that can be read.";

describe("ExploradorDeDados — empty catalog", () => {
  it("in list mode, says nothing was enabled and points to the panel", () => {
    render(<ExploradorDeDados connectionId="conn-1" soLiberadas />);
    expect(screen.getByText(NADA_LIBERADO)).toBeTruthy();
    expect(screen.queryByText("This database has no visible tables.")).toBeNull();
  });

  it("outside list mode, an empty database is still reported as empty", () => {
    render(<ExploradorDeDados connectionId="conn-1" />);
    expect(screen.getByText("This database has no visible tables.")).toBeTruthy();
    expect(screen.queryByText(NADA_LIBERADO)).toBeNull();
  });
});
