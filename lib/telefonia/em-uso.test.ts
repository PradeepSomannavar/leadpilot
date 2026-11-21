import { afterEach, describe, expect, it, vi } from "vitest";

import { telefoniaEmUso } from "./em-uso";

type Linha = Record<string, unknown>;

function bancoFalso(tabelas: Record<string, Linha[] | Error | { erro: string }>) {
  const from = vi.fn((tabela: string) => {
    const filtros: Array<[string, unknown]> = [];
    const consulta = {
      select: () => consulta,
      eq: (coluna: string, valor: unknown) => {
        filtros.push([coluna, valor]);
        return consulta;
      },
      limit: () => consulta,
      then: (resolver: (r: { data: Linha[] | null; error: unknown }) => unknown, rejeitar: (e: unknown) => unknown) => {
        const conteudo = tabelas[tabela] ?? [];
        if (conteudo instanceof Error) return Promise.reject(conteudo).then(resolver, rejeitar);
        if (!Array.isArray(conteudo)) return Promise.resolve({ data: null, error: { message: conteudo.erro } }).then(resolver, rejeitar);
        const data = conteudo.filter((l) => filtros.every(([c, v]) => l[c] === v)).slice(0, 1);
        return Promise.resolve({ data, error: null }).then(resolver, rejeitar);
      },
    };
    return consulta;
  });
  return { db: { from } as never, from };
}

const ORG = "org-1";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("telefoniaEmUso", () => {
  it("tronco salvo para a organização = ligada", async () => {
    const { db } = bancoFalso({ voip_trunk_settings: [{ organization_id: ORG }] });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(true);
  });

  it("sem tronco salvo, mas com número ativo (a entrada acha a org pelo número) = ligada", async () => {
    const { db } = bancoFalso({ phone_numbers: [{ id: "n1", organization_id: ORG, is_active: true }] });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(true);
  });

  it("número INATIVO não conta", async () => {
    const { db } = bancoFalso({ phone_numbers: [{ id: "n1", organization_id: ORG, is_active: false }] });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(false);
  });

  it("só histórico de ligação SIP = ligada (é o que a tela de Chamadas lista)", async () => {
    const { db } = bancoFalso({ voice_calls: [{ id: "c1", organization_id: ORG, provider: "sip" }] });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(true);
  });

  it("só histórico de ligação de WhatsApp (wacalls) = desligada: a tela de Chamadas abriria vazia", async () => {
    const { db } = bancoFalso({ voice_calls: [{ id: "c1", organization_id: ORG, provider: "wacalls" }] });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(false);
  });

  it("tronco da instalação (VOIP_TRUNK_ENDPOINT) = ligada, sem ler o banco", async () => {
    vi.stubEnv("VOIP_TRUNK_ENDPOINT", "trunk-da-instalacao");
    const { db, from } = bancoFalso({});
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  it("nada em lugar nenhum = desligada", async () => {
    const { db } = bancoFalso({});
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(false);
  });

  it("linhas de OUTRA organização não acendem o menu desta", async () => {
    const { db } = bancoFalso({
      voip_trunk_settings: [{ organization_id: "org-2" }],
      phone_numbers: [{ id: "n1", organization_id: "org-2", is_active: true }],
      voice_calls: [{ id: "c1", organization_id: "org-2", provider: "sip" }],
    });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(false);
  });

  it("erro numa fonte não apaga a outra: número ativo segue valendo", async () => {
    const { db } = bancoFalso({
      voip_trunk_settings: { erro: "boom" },
      voice_calls: new Error("rede"),
      phone_numbers: [{ id: "n1", organization_id: ORG, is_active: true }],
    });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(true);
  });

  it("erro em todas as fontes: desligada, sem lançar", async () => {
    const { db } = bancoFalso({
      voip_trunk_settings: { erro: "boom" },
      phone_numbers: new Error("rede"),
      voice_calls: { erro: "boom" },
    });
    await expect(telefoniaEmUso(db, ORG)).resolves.toBe(false);
  });
});
