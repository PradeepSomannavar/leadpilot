import { describe, expect, it } from "vitest";

import type { DestinatarioDaTransmissao } from "@/lib/channels/transmissao";

import { desfechoDaTransmissao } from "./transmissao";

const item = (x: Partial<DestinatarioDaTransmissao>): DestinatarioDaTransmissao => ({
  telefone: "5511987654321",
  status: "sent",
  idDaMensagem: "wamid.X",
  codigoDoErro: null,
  erro: null,
  enviadoEm: "2026-10-16T21:31:04.508Z",
  entregueEm: null,
  lidoEm: null,
  ...x,
});

const reserved = { status: "sending", sent_at: null, delivered_at: null, read_at: null };

describe("desfechoDaTransmissao", () => {
  it("reserved recipient delivered by provider becomes `delivered` with both timestamps", () => {
    expect(
      desfechoDaTransmissao(reserved, item({ status: "delivered", entregueEm: "2026-10-16T21:31:07.000Z" })),
    ).toEqual({ sent_at: "2026-10-16T21:31:04.508Z", delivered_at: "2026-10-16T21:31:07.000Z", status: "delivered" });
  });

  it("no downgrade: echo-provided `read` never regresses to `delivered` on delayed reports", () => {
    const read = { status: "read", sent_at: "t1", delivered_at: "t2", read_at: "t3" };
    expect(desfechoDaTransmissao(read, item({ status: "delivered", entregueEm: "t2" }))).toBeNull();
  });

  it("failure includes code and explanation and releases the reservation", () => {
    expect(
      desfechoDaTransmissao(
        reserved,
        item({ status: "failed", codigoDoErro: "131049", erro: "Meta chose not to deliver", enviadoEm: null }),
      ),
    ).toEqual({ status: "failed", last_error_code: "131049", last_error_detail: "Meta chose not to deliver", sending_at: null });
  });

  it("failure does not erase an existing delivery", () => {
    const delivered = { status: "delivered", sent_at: "t1", delivered_at: "t2", read_at: null };
    expect(desfechoDaTransmissao(delivered, item({ status: "failed", enviadoEm: null }))).toBeNull();
  });

  it("replied, opted-out and cancelled recipients retain status and gain only missing timestamps", () => {
    for (const status of ["replied", "opted_out", "cancelled"]) {
      expect(
        desfechoDaTransmissao(
          { status, sent_at: "t1", delivered_at: null, read_at: null },
          item({ status: "read", entregueEm: "t2", lidoEm: "t3" }),
        ),
      ).toEqual({ delivered_at: "t2", read_at: "t3" });
    }
  });

  it("provider-sent recipient requeued by a failed round is corrected by the report", () => {
    expect(desfechoDaTransmissao({ ...reserved, status: "pending" }, item({ status: "sent" }))).toEqual({
      sent_at: "2026-10-16T21:31:04.508Z",
      status: "sent",
    });
  });

  it("pending at provider or absent from report: unchanged", () => {
    expect(desfechoDaTransmissao(reserved, item({ status: "pending", enviadoEm: null }))).toBeNull();
    expect(desfechoDaTransmissao(reserved, undefined)).toBeNull();
  });
});
