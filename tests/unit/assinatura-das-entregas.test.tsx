import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app/actions/settings/updateComportamento", () => ({ updateComportamento: vi.fn() }));
vi.mock("@/app/actions/settings/updateModuloDaInstalacao", () => ({ updateModuloDaInstalacao: vi.fn() }));

import { FormularioDeComportamento, type AssinaturaNaTela } from "@/app/admin/(protected)/sistema/_form";
import {
  DELIVERY_WINDOW_DAYS,
  readDeliverySignature,
  evaluateDeliverySignatures,
} from "@/lib/channels/assinatura-das-entregas";
import type { ComportamentoDaInstalacao } from "@/lib/instalacao/comportamento";

const T_1 = "2026-10-05T10:00:00.000Z";
const T_2 = "2026-10-05T11:00:00.000Z";
const T_3 = "2026-10-05T12:00:00.000Z";

describe("the yes rule", () => {
  it("only signed on the window: yes", () => {
    expect(
      evaluateDeliverySignatures({ primeiraAssinadaEm: T_1, ultimaAssinadaEm: T_3, ultimaSemAssinaturaEm: null }).assinadas,
    ).toBe(true);
  });

  it("only without signature: no", () => {
    expect(
      evaluateDeliverySignatures({ primeiraAssinadaEm: null, ultimaAssinadaEm: null, ultimaSemAssinaturaEm: T_3 }).assinadas,
    ).toBe(false);
  });

  it("no delivery: no opinion", () => {
    expect(
      evaluateDeliverySignatures({ primeiraAssinadaEm: null, ultimaAssinadaEm: null, ultimaSemAssinaturaEm: null }).assinadas,
    ).toBeNull();
  });

  it("the ones without signature are all from BEFORE the first one signed (who updated): yes", () => {
    expect(
      evaluateDeliverySignatures({ primeiraAssinadaEm: T_2, ultimaAssinadaEm: T_3, ultimaSemAssinaturaEm: T_1 }).assinadas,
    ).toBe(true);
  });

  it("arrived without signature AFTER the first signed, even before the last (two numbers): no", () => {
    expect(
      evaluateDeliverySignatures({ primeiraAssinadaEm: T_1, ultimaAssinadaEm: T_3, ultimaSemAssinaturaEm: T_2 }).assinadas,
    ).toBe(false);
  });
});


function customerFalse(responses: Array<{ data: unknown; error: unknown }>) {
  const queries: Array<Array<[string, ...unknown[]]>> = [];
  const admin = {
    from(table: string) {
      const calls: Array<[string, ...unknown[]]> = [["from", table]];
      queries.push(calls);
      const answer = responses[queries.length - 1];
      const q: Record<string, (...a: unknown[]) => unknown> = {};
      for (const m of ["select", "eq", "gte", "is", "order", "limit"]) {
        q[m] = (...a: unknown[]) => {
          calls.push([m, ...a]);
          return q;
        };
      }
      q.maybeSingle = async () => answer;
      return q;
    },
  };
  return { admin: admin as never, consultas: queries };
}

describe("reading deliveries", () => {
  const now = new Date("2026-10-06T12:00:00.000Z");

  it("reads only the transport of the switch, in the window, by the partial index — and responds", async () => {
    const { admin, consultas: queries } = customerFalse([
      { data: { received_at: T_2 }, error: null },
      { data: { received_at: T_3 }, error: null },
      { data: { received_at: T_1 }, error: null },
    ]);
    const r = await readDeliverySignature(admin, now);
    expect(r).toEqual({ assinadas: true, ultimaAssinadaEm: T_3, ultimaSemAssinaturaEm: T_1 });

    const since = new Date(now.getTime() - DELIVERY_WINDOW_DAYS * 86_400_000).toISOString();
    expect(queries).toHaveLength(3);
    for (const c of queries) {
      expect(c).toContainEqual(["from", "webhook_events_log"]);
      expect(c).toContainEqual(["eq", "provider", "waha"]);
      expect(c).toContainEqual(["gte", "received_at", since]);
      expect(c).toContainEqual(["is", "archived_at", null]);
    }
    expect(queries[0]).toContainEqual(["eq", "valid_signature", true]);
    expect(queries[0]).toContainEqual(["order", "received_at", { ascending: true }]);
    expect(queries[1]).toContainEqual(["eq", "valid_signature", true]);
    expect(queries[1]).toContainEqual(["order", "received_at", { ascending: false }]);
    expect(queries[2]).toContainEqual(["eq", "valid_signature", false]);
    expect(queries[2]).toContainEqual(["order", "received_at", { ascending: false }]);
  });

  it("rejected reading does not become 'no deliveries': returns null, and the screen goes silent", async () => {
    const { admin } = customerFalse([
      { data: null, error: { message: "permission denied" } },
      { data: null, error: null },
      { data: null, error: null },
    ]);
    expect(await readDeliverySignature(admin, now)).toBeNull();
  });
});

const DISABLED: ComportamentoDaInstalacao = {
  orcamento_de_ia: "on",
  exigir_assinatura_no_webhook: false,
  divulgacao_de_pagamento: "inject",
  promessa_semantica: false,
};
const YES: AssinaturaNaTela = { assinadas: true, ultimaAssinada: "06/10/2026, 09:00", ultimaSemAssinatura: null };

describe("the screen, next to the switch", () => {
  afterEach(cleanup);

  it("yes + switch off: tells you when it was last and suggests turning it on", () => {
    render(<FormularioDeComportamento inicial={DISABLED} assinatura={YES} />);
    const block = screen.getByTestId("assinatura-das-entregas").textContent;
    expect(block).toContain("The latest WhatsApp deliveries arrived signed: yes (last one on 06/10/2026, 09:00).");
    expect(block).toContain("You can turn it on: WhatsApp already signs.");
  });

  it("yes + switch already connected: no suggest", () => {
    render(
      <FormularioDeComportamento inicial={{ ...DISABLED, exigir_assinatura_no_webhook: true }} assinatura={YES} />,
    );
    expect(screen.getByTestId("assinatura-das-entregas").textContent).not.toContain("Pode ligar");
  });

  it("no: says no, shows both dates and does not suggest", () => {
    render(
      <FormularioDeComportamento
        inicial={DISABLED}
        assinatura={{ assinadas: false, ultimaAssinada: "05/10/2026, 08:00", ultimaSemAssinatura: "06/10/2026, 10:00" }}
      />,
    );
    const block = screen.getByTestId("assinatura-das-entregas").textContent;
    expect(block).toContain("The latest WhatsApp deliveries arrived signed: no.");
    expect(block).toContain("Last signed: 05/10/2026, 08:00.");
    expect(block).toContain("Last unsigned: 06/10/2026, 10:00.");
    expect(block).not.toContain("Pode ligar");
  });

  it("reading failed: the screen says nothing", () => {
    render(<FormularioDeComportamento inicial={DISABLED} assinatura={null} />);
    expect(screen.queryByTestId("assinatura-das-entregas")).toBeNull();
  });
});
