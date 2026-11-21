// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { TimelineView } from "@/components/contacts/TimelineView";

const FUSO_DO_PROCESSO = process.env.TZ;

/** 2026-10-14T17:30Z = 14:30 em Brasília, 02:30 de 15/10 em Tóquio. */
const AGORA = new Date("2026-10-14T17:30:00.000Z");

vi.mock("@/hooks/contacts/useTimeline", () => ({
  useTimeline: () => ({
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: () => undefined,
    refetch: () => undefined,
    data: {
      pages: [
        {
          data: [
            {
              id: "a1",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",
              // 14:27 em Brasília — HOJE.
              payload: { note: "Hoje à tarde" },
              metadata: {},
              performed_at: "2026-10-14T17:27:14.000Z",
              performed_by_user_id: null,
            },
            {
              id: "a2",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",
              // 12:00 em Brasília — ONTEM.
              payload: { note: "Ontem à tarde" },
              metadata: {},
              performed_at: "2026-10-13T15:00:00.000Z",
              performed_by_user_id: null,
            },
            {
              id: "a3",
              organization_id: "org-1",
              lead_id: "l-1",
              contact_id: "c-1",
              source_module: "crm",
              source_id: null,
              type: "note",
              // 10:00 em Brasília — ANTEONTEM, para o caminho da data.
              payload: { note: "Antes de ontem" },
              metadata: {},
              performed_at: "2026-10-12T13:00:00.000Z",
              performed_by_user_id: null,
            },
          ],
        },
      ],
    },
  }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useLocaleDeData: () => ptBR };
});

/** Os rótulos dos cabeçalhos, na ordem em que a tela os desenha. */
function cabecalhos(): string[] {
  return screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
}

/** Desenha a timeline no fuso pedido e devolve os rótulos do cabeçalho do dia. */
function desenharNoFuso(fuso: string): string[] {
  process.env.TZ = fuso;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  render(<TimelineView contactId="c-1" />);
  return cabecalhos();
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

afterAll(() => {
  if (FUSO_DO_PROCESSO === undefined) delete process.env.TZ;
  else process.env.TZ = FUSO_DO_PROCESSO;
});

describe("linha do tempo do contato: o cabeçalho do dia segue o fuso de quem lê", () => {
  it("em Brasília, o que aconteceu hoje fica sob 'Hoje' (e não sob 'Ontem')", () => {
    process.env.TZ = "America/Sao_Paulo";

    expect(process.env.TZ).toBe("America/Sao_Paulo");
    expect(new Date("2026-10-14").getDate()).toBe(13);

    expect(desenharNoFuso("America/Sao_Paulo")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });

  it("em UTC nada muda: os mesmos rótulos de antes do conserto (controle)", () => {
    expect(desenharNoFuso("UTC")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });

  it("a leste de UTC (Tóquio) também não desloca (controle)", () => {
    // Em Tóquio, meia-noite UTC é 09:00 do MESMO dia local: este fuso não
    // reproduz o defeito, então ele é controle — não prova o conserto.
    expect(desenharNoFuso("Asia/Tokyo")).toEqual(["Today", "Yesterday", "12/10/2026"]);
  });
});
