import { describe, expect, it } from "vitest";

import { podarHistoricoDeCaptacao } from "@/lib/webhooks/retencao-da-captacao";
import {
  RETENCAO_CAPTACAO_DIAS_PADRAO,
  RETENCAO_CAPTACAO_DIAS_PISO,
} from "@/lib/retencao/politica";

interface Pedido {
  tabela: string;
  op: string;
  limiteRecebido?: string;
  colunaDoLt?: string;
  loteRecebido?: number;
  filtrouOrganizacao: boolean;
}

/** Duble mínimo do client: registra o que foi pedido, devolve o que mandarem. */
function fakeAdmin(resposta: { data?: { id: string }[]; error?: { message: string } } = {}) {
  const pedidos: Pedido[] = [];
  const admin = {
    from(tabela: string) {
      const p: Pedido = { tabela, op: "", filtrouOrganizacao: false };
      const q: Record<string, unknown> = {
        delete() {
          p.op = "delete";
          return q;
        },
        lt(coluna: string, valor: string) {
          p.colunaDoLt = coluna;
          p.limiteRecebido = valor;
          return q;
        },
        eq(coluna: string) {
          if (coluna === "organization_id") p.filtrouOrganizacao = true;
          return q;
        },
        select() {
          return q;
        },
        order() {
          return q;
        },
        limit(n: number) {
          p.loteRecebido = n;
          pedidos.push(p);
          return Promise.resolve({
            data: resposta.data ?? [],
            error: resposta.error ?? null,
          });
        },
      };
      return q;
    },
  };
  return { admin: admin as never, pedidos };
}

/** Quantos dias atrás está o limite que a poda mandou ao banco. */
function diasNoLimite(iso: string): number {
  return Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

describe("poda do histórico de captação — o piso", () => {
  it("um horizonte ABAIXO do piso é elevado ao piso, não obedecido", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "1" }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PISO);
      expect(diasNoLimite(pedidos[0]!.limiteRecebido!)).toBe(RETENCAO_CAPTACAO_DIAS_PISO);
    });
  });

  it("zero não desliga a poda nem apaga tudo — e cai no PADRÃO, não no piso", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "0" }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
    });
  });

  it("NEGATIVO também cai no padrão — nunca vira uma data no futuro", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "-30" }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
      expect(diasNoLimite(pedidos[0]!.limiteRecebido!)).toBeGreaterThan(0);
    });
  });

  it("um horizonte ACIMA do piso é obedecido — o piso é chão, não teto", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then((r) => {
      expect(r.diasAplicados).toBe(365);
      expect(diasNoLimite(pedidos[0]!.limiteRecebido!)).toBe(365);
    });
  });

  it("o piso não é generoso demais a ponto de nunca podar", () => {
    expect(RETENCAO_CAPTACAO_DIAS_PISO).toBeGreaterThanOrEqual(30);
    expect(RETENCAO_CAPTACAO_DIAS_PISO).toBeLessThan(RETENCAO_CAPTACAO_DIAS_PADRAO);
  });
});

describe("poda do histórico de captação — o que ela NÃO faz", () => {
  it("não sabe escolher organização — não é apagador dirigido", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then(() => {
      expect(pedidos[0]!.filtrouOrganizacao).toBe(false);
    });
  });

  it("varre pela ponta mais velha, por received_at (a coluna do índice da 0174)", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365" }).then(() => {
      expect(pedidos[0]!.tabela).toBe("webhook_lead_captures");
      expect(pedidos[0]!.op).toBe("delete");
      expect(pedidos[0]!.colunaDoLt).toBe("received_at");
    });
  });

  it("pede no máximo o tamanho do lote — nunca uma varredura sem teto", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 42 }).then(() => {
      expect(pedidos[0]!.loteRecebido).toBe(42);
    });
  });

  it("lote CHEIO significa fila — a próxima rodada continua", () => {
    const cheio = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
    const { admin } = fakeAdmin({ data: cheio });
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 10 }).then((r) => {
      expect(r.apagadas).toBe(10);
      expect(r.temMais).toBe(true);
    });
  });

  it("lote com FOLGA significa que acabou", () => {
    const { admin } = fakeAdmin({ data: [{ id: "c1" }] });
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 10 }).then((r) => {
      expect(r.temMais).toBe(false);
    });
  });

  it("erro do banco SOBE — a poda não engole a falha (issue #1721)", async () => {
    const { admin } = fakeAdmin({ error: { message: "connection reset" } });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toThrow(
      /webhook_lead_captures: connection reset/,
    );
  });
});

describe("poda do histórico de captação — a chave ausente e o lixo", () => {
  it("chave AUSENTE usa o padrão sem aviso — é o caminho de toda instalação que nunca editou .env", () => {
    const { admin, pedidos } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: undefined }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
      expect(diasNoLimite(pedidos[0]!.limiteRecebido!)).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
    });
  });

  it("valor NÃO-NUMÉRICO cai no padrão, não no piso — lixo não encurta a retenção", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "trezentos" }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
    });
  });

  it("sufixo silencioso é lixo, não 365 — `365d` não passa como número", () => {
    const { admin } = fakeAdmin();
    return podarHistoricoDeCaptacao(admin, { diasBrutos: "365d" }).then((r) => {
      expect(r.diasAplicados).toBe(RETENCAO_CAPTACAO_DIAS_PADRAO);
    });
  });
});
