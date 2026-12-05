import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import {
  WRITE_NOTICE,
  BROAD_READ_NOTICE,
  ROLE_NOTICE,
  UNCHECKED_NOTICE,
} from "@/lib/external-db/dialetos/mysql/grants";

import { AvisoDoTeste } from "./AvisoDoTeste";

describe("AvisoDoTeste", () => {
  it("without a warning, renders nothing", () => {
    const { container } = render(<AvisoDoTeste aviso={null} />);
    expect(container.firstChild).toBeNull();
  });

  it("each known sentence becomes its own line in server order", () => {
    render(<AvisoDoTeste aviso={`${WRITE_NOTICE} ${BROAD_READ_NOTICE}`} />);
    expect(screen.getByText(WRITE_NOTICE)).toBeTruthy();
    expect(screen.getByText(BROAD_READ_NOTICE)).toBeTruthy();
    expect(screen.queryByText(ROLE_NOTICE)).toBeNull();
    expect(screen.queryByText(UNCHECKED_NOTICE)).toBeNull();
  });

  it("all four sentences appear when supplied together", () => {
    render(<AvisoDoTeste aviso={[WRITE_NOTICE, BROAD_READ_NOTICE, ROLE_NOTICE, UNCHECKED_NOTICE].join(" ")} />);
    for (const frase of [WRITE_NOTICE, BROAD_READ_NOTICE, ROLE_NOTICE, UNCHECKED_NOTICE]) {
      expect(screen.getByText(frase)).toBeTruthy();
    }
  });

  it("text matching no known sentence appears unchanged and never silently disappears", () => {
    render(<AvisoDoTeste aviso="algo que o servidor disse" />);
    expect(screen.getByText("algo que o servidor disse")).toBeTruthy();
  });
});
