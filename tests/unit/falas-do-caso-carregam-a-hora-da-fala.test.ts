import { describe, expect, it } from "vitest";

import {
  snapshotDoCaso,
  type FalaDaConversa,
} from "@/lib/agent-engine/agent/conversa-do-caso/contexto";
import { falasDoSnapshot } from "@/lib/agent-engine/agent/conversa-do-caso/leitura";

const ABERTO_EM = "2026-11-04T12:00:00.000Z";

/** O histórico como o turno o recebe (`LeadContextMessage`): ISO com offset. */
const HISTORICO = [
  { direction: "inbound", body: "oi, bom dia", sent_at: "2026-11-04T09:10:00-03:00" },
  { direction: "outbound", body: "bom dia! como posso ajudar?", sent_at: "2026-11-04T09:11:30-03:00" },
  { direction: "inbound", body: "quero remarcar", sent_at: "2026-11-04T10:42:00-03:00" },
];

function quando(falas: FalaDaConversa[]): string[] {
  return falas.map((f) => f.quando);
}

describe("as falas congeladas no caso humano carregam a hora de cada fala", () => {
  it("a ESCRITA grava o carimbo de cada mensagem, não só o texto", () => {
    const snapshot = snapshotDoCaso("Ana", HISTORICO);
    const falas = snapshot.last_messages as Array<Record<string, unknown>>;
    expect(falas.map((f) => f.sent_at)).toEqual(HISTORICO.map((m) => m.sent_at));
  });

  it("ida e volta: o que o turno grava é o que a tela mostra", () => {
    const snapshot = snapshotDoCaso("Ana", HISTORICO);
    expect(quando(falasDoSnapshot(snapshot, ABERTO_EM))).toEqual([
      "2026-11-04T12:10:00.000Z",
      "2026-11-04T12:11:30.000Z",
      "2026-11-04T13:42:00.000Z",
    ]);
  });

  it("a LEITURA aceita a forma do driver (`Date`), não só a do jsonb (string)", () => {
    const snapshot = {
      last_messages: [
        {
          direction: "inbound",
          body: "oi",
          // O que uma coluna `timestamptz` entrega pelo pool `pg`.
          sent_at: new Date("2026-11-04T09:10:00-03:00"),
        },
      ],
    };
    expect(quando(falasDoSnapshot(snapshot, ABERTO_EM))).toEqual(["2026-11-04T12:10:00.000Z"]);
  });

  it("snapshot ANTIGO (sem carimbo) e hora ilegível caem no `abertoEm`, nunca em `NaN`", () => {
    expect(
      quando(falasDoSnapshot({ last_messages: [{ direction: "inbound", body: "oi" }] }, ABERTO_EM)),
    ).toEqual([ABERTO_EM]);
    expect(
      quando(
        falasDoSnapshot(
          { last_messages: [{ direction: "inbound", body: "oi", sent_at: "nem data" }] },
          ABERTO_EM,
        ),
      ),
    ).toEqual([ABERTO_EM]);
  });
});
