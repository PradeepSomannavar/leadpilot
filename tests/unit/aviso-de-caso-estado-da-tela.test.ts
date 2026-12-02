import { describe, expect, it } from "vitest";

import {
  JANELA_DO_DESCARTE_DIAS,
  avisosDaTela,
  normalizarTelefoneDeAviso,
  podeLigarOAviso,
  telefoneDeAvisoValido,
  type FatosDaTelaDeAviso,
} from "@/lib/escalacao/estado-do-aviso";

const NOW = new Date("2026-09-18T12:00:00.000Z");
const CHANNEL_QR = "11111111-1111-4111-8111-111111111111";
const CHANNEL_OFFICIAL = "22222222-2222-4222-8222-222222222222";


function facts(patch: Partial<FatosDaTelaDeAviso> = {}): FatosDaTelaDeAviso {
  return {
    conexoes: [
      {
        id: CHANNEL_QR,
        nome: "Plantão",
        status: "WORKING",
        aceitaMensagemLivre: true,
        atendeClientes: false,
      },
    ],
    config: {
      channelSessionId: CHANNEL_QR,
      telefone: "+5531998966398",
      rotulo: "Ana's on-call shift",
      ligado: true,
      respostaWhatsappHabilitada: false,
    },
    urlPublicaOk: true,
    agentesPublicados: { total: 1, comCasos: 1, assistidos: 0 },
    atendimentoExterno: false,
    descarte: { ignoradas: 0, ultimaEm: null },
    aquecimento: null,
    agora: NOW,
    ...patch,
  };
}

const codes = (f: FatosDaTelaDeAviso) => avisosDaTela(f).map((a) => a.codigo);

describe("the warning phone", () => {
  it("accepts only E.164 — the SAME form as the bank CHECK", () => {
    expect(telefoneDeAvisoValido("+5531998966398")).toBe(true);
    expect(telefoneDeAvisoValido("5531998966398")).toBe(false);
    expect(telefoneDeAvisoValido("+0531998966398")).toBe(false);
    expect(telefoneDeAvisoValido("+5531999")).toBe(false);
    expect(telefoneDeAvisoValido("+5531998966398123456")).toBe(false);
  });

  it("normalizes what the person types to the form that the bank accepts", () => {
    expect(normalizarTelefoneDeAviso("(31) 99896-6398")).toBe("+31998966398");
    expect(normalizarTelefoneDeAviso("+55 31 99896-6398")).toBe("+5531998966398");


    expect(normalizarTelefoneDeAviso("")).toBe("");
    expect(normalizarTelefoneDeAviso("   ")).toBe("");
  });
});

describe("Can you turn on the warning?", () => {
  it("yes when there is a connection that sends free text, a valid number and a public address", () => {
    expect(podeLigarOAviso(facts())).toBe(true);
  });

  it("not without a public address — the warning link would not open anything", () => {
    expect(podeLigarOAviso(facts({ urlPublicaOk: false }))).toBe(false);
  });

  it("no without valid number", () => {
    const f = facts();
    expect(
      podeLigarOAviso({ ...f, config: { ...f.config!, telefone: "31998966398" } }),
    ).toBe(false);
  });

  it("not when the chosen connection does not send free text", () => {
    expect(
      podeLigarOAviso(
        facts({
          conexoes: [
            {
              id: CHANNEL_OFFICIAL,
              nome: "Oficial",
              status: "WORKING",
              aceitaMensagemLivre: false,
              atendeClientes: false,
            },
          ],
          config: {
            channelSessionId: CHANNEL_OFFICIAL,
            telefone: "+5531998966398",
            rotulo: null,
            ligado: false,
          },
        }),
      ),
    ).toBe(false);
  });

  it("not when the chosen connection disappeared from the list (removed)", () => {
    const f = facts();
    expect(podeLigarOAviso({ ...f, config: { ...f.config!, channelSessionId: null } })).toBe(false);
  });
});

describe("the states that block", () => {
  it("no connection — the status of every newly installed VPS", () => {
    const list = avisosDaTela(facts({ conexoes: [], config: null, aquecimento: null }));
    expect(list[0]?.codigo).toBe("sem_conexao");
    expect(list[0]?.bloqueia).toBe(true);
  });

  it("only official channel — it is not used for internal warning, and the screen says so", () => {
    const list = avisosDaTela(
      facts({
        conexoes: [
          {
            id: CHANNEL_OFFICIAL,
            nome: "Oficial",
            status: "WORKING",
            aceitaMensagemLivre: false,
            atendeClientes: true,
          },
        ],
        config: null,
      }),
    );
    expect(list.map((a) => a.codigo)).toContain("so_canal_oficial");
    expect(list.find((a) => a.codigo === "so_canal_oficial")?.bloqueia).toBe(true);

    expect(list.map((a) => a.codigo)).not.toContain("sem_conexao");
  });

  describe("the official number with approved model (migration 9094)", () => {
    const TEMPLATE = { id: "33333333-3333-4333-8333-333333333333", nome: "aviso_da_equipe", idioma: "pt_BR", corpo: "Aviso: {{1}}" };
    const official = (templates: (typeof TEMPLATE)[]) => ({
      id: CHANNEL_OFFICIAL,
      nome: "Oficial",
      status: "WORKING",
      aceitaMensagemLivre: false,
      atendeClientes: false,
      modelos: templates,
    });
    const configOfficial = (templateId: string | null) => ({
      channelSessionId: CHANNEL_OFFICIAL,
      telefone: "+5531900000001",
      rotulo: null,
      ligado: false,
      modeloId: templateId,
    });

    it("with a model that fits, the official is no longer 'your numbers don't fit'", () => {
      const list = avisosDaTela(facts({ conexoes: [official([TEMPLATE])], config: null }));
      expect(list.map((a) => a.codigo)).not.toContain("so_canal_oficial");
    });

    it("chosen WITH the model it fits: it turns on, and nothing blocks it", () => {
      const f = facts({ conexoes: [official([TEMPLATE])], config: configOfficial(TEMPLATE.id) });
      expect(podeLigarOAviso(f)).toBe(true);
      expect(avisosDaTela(f).filter((a) => a.bloqueia)).toEqual([]);
    });

    it("chosen WITHOUT a model, or with one that no longer works: it stops, and says why", () => {
      for (const templateId of [null, "44444444-4444-4444-8444-444444444444"]) {
        const f = facts({ conexoes: [official([TEMPLATE])], config: configOfficial(templateId) });
        expect(podeLigarOAviso(f), String(templateId)).toBe(false);
        const notice = avisosDaTela(f).find((a) => a.codigo === "oficial_sem_modelo");
        expect(notice, String(templateId)).toMatchObject({ bloqueia: true, dados: { conexao: "Oficial", modelos: 1 } });
      }
    });

    it("model blocking comes BEFORE alerts — whoever gets stuck reads it first", () => {
      const f = facts({
        conexoes: [{ ...official([TEMPLATE]), atendeClientes: true }],
        config: configOfficial(null),
      });
      const codes = avisosDaTela(f).map((a) => a.codigo);
      expect(codes.indexOf("oficial_sem_modelo")).toBeLessThan(codes.indexOf("conexao_atende_clientes"));
    });

    it("free text connection ignores model: connects without it", () => {
      expect(podeLigarOAviso(facts())).toBe(true);
      expect(avisosDaTela(facts()).map((a) => a.codigo)).not.toContain("oficial_sem_modelo");
    });
  });

  it("without public address — blocks, because the warning link would not open anything", () => {
    const list = avisosDaTela(facts({ urlPublicaOk: false }));
    expect(list.find((a) => a.codigo === "sem_endereco_publico")?.bloqueia).toBe(true);
  });

  it("the chosen connection was removed — the bank disconnected by itself and the account screen", () => {
    const f = facts();
    const list = avisosDaTela({
      ...f,
      config: { ...f.config!, channelSessionId: null, ligado: false },
    });
    expect(list.map((a) => a.codigo)).toContain("conexao_removida");
  });

  it("the ARCHIVED connection disappears from the list and says the same sentence", () => {
    const f = facts();
    const list = avisosDaTela({ ...f, conexoes: [] });
    expect(list.map((a) => a.codigo)).toContain("conexao_removida");
  });
});

describe("the states that alert without blocking", () => {
  it("connection serving customers is allowed — owner's decision, with alert", () => {
    const f = facts();
    const list = avisosDaTela({
      ...f,
      conexoes: [{ ...f.conexoes[0]!, atendeClientes: true }],
    });
    const notice = list.find((a) => a.codigo === "conexao_atende_clientes");
    expect(notice).toBeDefined();
    expect(notice?.bloqueia).toBe(false);
    expect(podeLigarOAviso({ ...f, conexoes: [{ ...f.conexoes[0]!, atendeClientes: true }] })).toBe(
      true,
    );
  });

  it("connection down: alert, not blocking — warnings wait up to 24 hours", () => {
    const f = facts();
    const list = avisosDaTela({
      ...f,
      conexoes: [{ ...f.conexoes[0]!, status: "STOPPED" }],
    });
    expect(list.find((a) => a.codigo === "conexao_fora_do_ar")?.bloqueia).toBe(false);
  });

  it("no agents with connected cases — no warning will go out from anyone", () => {
    expect(codes(facts({ agentesPublicados: { total: 2, comCasos: 0, assistidos: 0 } }))).toContain(
      "casos_desligados",
    );

    expect(codes(facts({ agentesPublicados: { total: 0, comCasos: 0, assistidos: 0 } }))).toContain(
      "casos_desligados",
    );
  });

  it("all agents in assisted mode — they suggest, do not open case alone", () => {
    expect(codes(facts({ agentesPublicados: { total: 2, comCasos: 2, assistidos: 2 } }))).toContain(
      "agente_assistido",
    );

    expect(
      codes(facts({ agentesPublicados: { total: 2, comCasos: 2, assistidos: 1 } })),
    ).not.toContain("agente_assistido");
  });

  it("not measuring is not measuring zero: `null` does not invent any alert", () => {
    const list = codes(facts({ agentesPublicados: null }));
    expect(list).not.toContain("casos_desligados");
    expect(list).not.toContain("agente_assistido");
  });

  it("organization in external service — whoever conducts it does not open a case here", () => {
    expect(codes(facts({ atendimentoExterno: true }))).toContain("atendimento_externo");
  });
});

describe("states that only report", () => {
  it("warm-up: the screen shows the day's ceiling of the number she recommended", () => {
    const list = avisosDaTela(
      facts({ aquecimento: { enviadosHoje: 7, teto: 20, fimEm: "2026-10-12T00:00:00.000Z" } }),
    );
    const notice = list.find((a) => a.codigo === "aquecimento");
    expect(notice?.dados).toMatchObject({ enviadosHoje: 7, teto: 20 });
    expect(notice?.bloqueia).toBe(false);
  });

  it("number not heated (no roof) does not become an alert", () => {
    expect(
      codes(facts({ aquecimento: { enviadosHoje: 300, teto: null, fimEm: null } })),
    ).not.toContain("aquecimento");
  });

  it("recent disposal appears — this is what prevents silence from seeming like a defect", () => {
    const yesterday = new Date(NOW.getTime() - 24 * 3600_000).toISOString();
    const list = avisosDaTela(facts({ descarte: { ignoradas: 3, ultimaEm: yesterday } }));
    const notice = list.find((a) => a.codigo === "descarte_acontecendo");
    expect(notice?.dados).toMatchObject({ ignoradas: 3, ultimaEm: yesterday, comandos: 0 });
  });

  it("with the WhatsApp response turned on, the discard prompts the screen to teach the command", () => {
    const yesterday = new Date(NOW.getTime() - 24 * 3600_000).toISOString();
    const base = facts();
    const list = avisosDaTela(facts({
      descarte: { ignoradas: 3, ultimaEm: yesterday },
      config: { ...base.config!, respostaWhatsappHabilitada: true },
    }));
    expect(list.find((a) => a.codigo === "descarte_acontecendo")?.dados).toMatchObject({ comandos: 1 });
  });

  it("discard OLD does not appear — the counter is accumulated, and the window is recency", () => {
    const old = new Date(
      NOW.getTime() - (JANELA_DO_DESCARTE_DIAS + 1) * 24 * 3600_000,
    ).toISOString();
    expect(codes(facts({ descarte: { ignoradas: 3, ultimaEm: old } }))).not.toContain(
      "descarte_acontecendo",
    );
  });

  it("counter without date does not appear — number without when it does not respond at all", () => {
    expect(codes(facts({ descarte: { ignoradas: 9, ultimaEm: null } }))).not.toContain(
      "descarte_acontecendo",
    );
  });
});

describe("order and completeness", () => {
  it("what blocks comes before what only alerts", () => {
    const list = avisosDaTela(
      facts({
        urlPublicaOk: false,
        atendimentoExterno: true,
        descarte: { ignoradas: 2, ultimaEm: NOW.toISOString() },
      }),
    );
    const firstWithoutLock = list.findIndex((a) => !a.bloqueia);
    const lastWithLock = list.map((a) => a.bloqueia).lastIndexOf(true);
    expect(lastWithLock).toBeLessThan(firstWithoutLock);
  });

  it("healthy installation shows no alert", () => {
    expect(avisosDaTela(facts())).toEqual([]);
  });

  it("no code leaves the declared tuple", () => {
    const list = avisosDaTela(
      facts({
        conexoes: [],
        config: null,
        urlPublicaOk: false,
        agentesPublicados: { total: 0, comCasos: 0, assistidos: 0 },
        atendimentoExterno: true,
        descarte: { ignoradas: 1, ultimaEm: NOW.toISOString() },
      }),
    );
    expect(list.length).toBeGreaterThan(0);
    for (const notice of list) expect(typeof notice.codigo).toBe("string");
  });
});
