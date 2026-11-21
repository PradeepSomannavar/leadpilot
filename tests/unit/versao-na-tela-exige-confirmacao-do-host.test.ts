import { describe, expect, it } from "vitest";

import { RUN_STALE_AFTER_MS, sucessoJaInstalado } from "@/lib/system/update-run";

const FIM = "2026-09-01T12:00:00.000Z";

/** O run que terminou bem: pediu `1.32.0`. Pedido, não fato. */
const RUN = { status: "success", to_version: "1.32.0" };

/** O que o host escreveu por último em `current_version` — e ficou nisso. */
const HOST_CONFIRMOU_POR_ULTIMO = "2026-08-20T09:00:00.000Z";

/** Uma batida de heartbeat dentro da validade da assunção. */
const DENTRO_DA_VALIDADE = new Date(Date.parse(FIM) + 60_000);

/** A primeira batida possível DEPOIS da validade: é aqui que ela perde a vez. */
const PASSADA_A_VALIDADE = new Date(Date.parse(FIM) + RUN_STALE_AFTER_MS + 1_000);

describe("a tela não afirma como instalada uma versão que o host não confirmou", () => {
  it("host calado além do prazo: a versão do run deixa de falar pela versão no ar", () => {
    expect(sucessoJaInstalado(HOST_CONFIRMOU_POR_ULTIMO, FIM, RUN, PASSADA_A_VALIDADE)).toBe(false);
  });

  it("host calado, mas dentro do prazo: a tela sabe que terminou — sem afirmar a versão nova", () => {
    // Este é o degrau que o prazo NÃO pode quebrar: aqui o botão continuaria
    // mandando instalar de novo o que o run acabou de instalar.
    expect(sucessoJaInstalado(HOST_CONFIRMOU_POR_ULTIMO, FIM, RUN, DENTRO_DA_VALIDADE)).toBe(true);
  });

  it("a fronteira é fechada: no último instante da validade o run ainda atende", () => {
    const limite = new Date(Date.parse(FIM) + RUN_STALE_AFTER_MS);
    expect(sucessoJaInstalado(HOST_CONFIRMOU_POR_ULTIMO, FIM, RUN, limite)).toBe(true);
  });

  it("host confirmou o `to_version` do run: a versão afirmada passa a ser a dele", () => {
    expect(sucessoJaInstalado("2026-09-01T12:05:00.000Z", FIM, RUN, DENTRO_DA_VALIDADE)).toBe(false);
  });

  it("host confirmou, mas OUTRA versão (o container ficou na antiga) também vence", () => {
    // O heartbeat chegou — só que contando a verdade incômoda: subiu `1.23.0`
    // ou nem subiu. A tela não pode completar a frase do host.
    expect(sucessoJaInstalado("2026-09-01T12:05:00.000Z", FIM, RUN, PASSADA_A_VALIDADE)).toBe(false);
  });

  it("sem heartbeat nunca: ausência de confirmação não é confirmação", () => {
    expect(sucessoJaInstalado(null, FIM, RUN, PASSADA_A_VALIDADE)).toBe(false);
  });
});
