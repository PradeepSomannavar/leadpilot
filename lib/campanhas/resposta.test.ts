import { describe, expect, it } from "vitest";

import {
  destinatarioQueEssaRespostaFecha,
  JANELA_DE_ATRIBUICAO_MS,
  type DestinatarioCandidato,
} from "./resposta";

const NOW = new Date("2026-09-18T12:00:00.000Z");

function sent(over: Partial<DestinatarioCandidato> & { hAtras: number }): DestinatarioCandidato {
  return {
    id: over.id ?? "r1",
    status: over.status ?? "sent",
    sent_at: new Date(NOW.getTime() - over.hAtras * 3_600_000).toISOString(),
    replied_at: over.replied_at ?? null,
  };
}

describe("which send this response answers", () => {
  it("closes the most recent send within the window", () => {
    const chosen = destinatarioQueEssaRespostaFecha(
      [sent({ id: "velho", hAtras: 40 }), sent({ id: "novo", hAtras: 2 })],
      NOW,
    );
    expect(chosen?.id).toBe("novo");
  });

  it("72-hour boundary: inside counts, outside does not", () => {
    const inside = destinatarioQueEssaRespostaFecha([sent({ hAtras: 71 })], NOW);
    expect(inside).not.toBeNull();
    const outside = destinatarioQueEssaRespostaFecha([sent({ hAtras: 73 })], NOW);


    expect(outside).toBeNull();
    expect(JANELA_DE_ATRIBUICAO_MS).toBe(72 * 3_600_000);
  });

  it("already-replied recipients do not reply again: repeated events do not duplicate metrics", () => {
    const rows = [sent({ hAtras: 2, replied_at: "2026-09-18T10:00:00.000Z" })];
    expect(destinatarioQueEssaRespostaFecha(rows, NOW)).toBeNull();
  });

  it("promotes only SENT recipients: pending, failed, skipped and cancelled never become replies", () => {
    for (const status of ["pending", "queued", "sending", "failed", "skipped", "cancelled"]) {
      expect(destinatarioQueEssaRespostaFecha([sent({ hAtras: 1, status })], NOW), status).toBeNull();
    }
    for (const status of ["sent", "delivered", "read"]) {
      expect(destinatarioQueEssaRespostaFecha([sent({ hAtras: 1, status })], NOW), status).not.toBeNull();
    }
  });

  it("sends AFTER the response are not what it answers", () => {


    const rows = [sent({ id: "depois", hAtras: -1 }), sent({ id: "antes", hAtras: 3 })];
    expect(destinatarioQueEssaRespostaFecha(rows, NOW)?.id).toBe("antes");
  });

  it("missing send timestamps or corrupt dates are ignored without crashing", () => {
    const withoutDate: DestinatarioCandidato = { id: "x", status: "sent", sent_at: null, replied_at: null };
    const garbage: DestinatarioCandidato = { id: "y", status: "sent", sent_at: "ontem", replied_at: null };
    expect(destinatarioQueEssaRespostaFecha([withoutDate, garbage], NOW)).toBeNull();
  });

  it("empty lists select nobody", () => {
    expect(destinatarioQueEssaRespostaFecha([], NOW)).toBeNull();
  });
});
