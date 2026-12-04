import { describe, expect, it } from "vitest";
import {
  blocoDeEstrategiaParaAgente,
  estrategiaDoCandidato,
  instrucaoDeAbordagemFria,
  montarDadosDeAbordagem,
  montarEstrategia,
  normalizarNicho,
  pontuarCandidato,
  rotuloDaClasse,
  rotuloDoItem,
  vocabularioDoNicho,
  type EntradaDaEstrategia,
} from "@/lib/prospecting/estrategia-site";
import {
  campaignConfigSchema,
  ofertasDaCampanhaSchema,
  prospectingInputSchema,
} from "@/lib/prospecting/schema";

const base: EntradaDaEstrategia = {
  classe: "sem-site",
  problemas: [],
  checklist: { tem: [], falta: ["whatsapp", "tel"] },
  nota: 4.9,
  numAvaliacoes: 120,
  temInstagram: true,
  ofertas: ["site"],
  nicho: "clínica de estética",
  provisorio: false,
  status: "new",
  followUpsEnviados: 0,
};

describe("complementary: the automation offer alongside the website", () => {
  const PHRASE_CRM = "Beyond the website, automated support answers people who reach out after hours, without replacing anyone on the team.";
  const PHRASE_N_8_N = "Beyond the website, automations remove repetitive work, without replacing anyone on the team.";

  it("aggregator (social network only) with CRM automation brings the phrase “out of hours service”", () => {
    const e = montarEstrategia({ ...base, classe: "agregador", ofertas: ["site", "automacao_crm"], numAvaliacoes: 20 });
    expect(e.cenario).toBe("Social media only");
    expect(e.complementar).toBe(PHRASE_CRM);
  });

  it("N8N automation brings the phrase of automations that take away repeated work", () => {
    const e = montarEstrategia({ ...base, classe: "sem-site", ofertas: ["site", "automacao_n8n"], numAvaliacoes: 20 });
    expect(e.complementar).toBe(PHRASE_N_8_N);
  });

  it("the two automations in a single sentence, with both ideas", () => {
    const e = montarEstrategia({ ...base, classe: "agregador", ofertas: ["site", "automacao_crm", "automacao_n8n"], numAvaliacoes: 20 });
    expect(e.complementar).toContain("Beyond the website, automated support answers people who reach out after hours and automations remove repetitive work, without replacing anyone on the team.");
    expect(e.complementar).toContain("Beyond the website, automated support answers people who reach out after hours and automations remove repetitive work, without replacing anyone on the team.");
    expect(e.complementar?.startsWith("Beyond the website")).toBe(true);
  });

  it("only ['site'] does not bring additional", () => {
    expect(montarEstrategia({ ...base, classe: "agregador", ofertas: ["site"], numAvaliacoes: 20 }).complementar).toBeNull();
  });

  it("'Site ok, high demand' remains the same: automation is already the angle, complement null", () => {
    const e = montarEstrategia({ ...base, classe: "site-ok", ofertas: ["site", "automacao_crm"], numAvaliacoes: 120 });
    expect(e.cenario).toBe("Site OK, high demand");
    expect(e.angulo).toContain("automation");
    expect(e.complementar).toBeNull();
  });

  it("provisional verification does not gain additional, even with automation checked", () => {
    const e = montarEstrategia({ ...base, classe: "fora-do-ar", provisorio: true, ofertas: ["automacao_crm"] });
    expect(e.cenario).toBe("Verification pending");
    expect(e.complementar).toBeNull();
  });

  it("the field exists in every sector, including the 'Site ok' without volume", () => {
    const e = montarEstrategia({ ...base, classe: "site-ok", ofertas: ["automacao_crm"], numAvaliacoes: 10 });
    expect(e.cenario).toBe("Site OK");
    expect(e.complementar).toBe("Automated support answers people who reach out after hours, without replacing anyone on the team.");
    expect(montarEstrategia({ ...base, classe: "site-ok", ofertas: ["site"], numAvaliacoes: 10 })).toHaveProperty(
      "complementar",
      null,
    );
  });

  it.each<{ ofertas: EntradaDaEstrategia["ofertas"] }>([
    { ofertas: ["automacao_crm"] },
    { ofertas: ["automacao_n8n"] },
    { ofertas: ["automacao_crm", "automacao_n8n"] },
  ])("automation without a website does not advertise a website in the new phrase: $offers", ({ ofertas: offers }) => {
    const e = montarEstrategia({ ...base, classe: "agregador", ofertas: offers, numAvaliacoes: 20 });
    expect(e.complementar).not.toBeNull();
    expect(e.complementar).not.toMatch(/Website/i);
  });
});

describe("website strategy", () => {
  it("no-site with Instagram sells complement, not substitute", () => {
    const e = montarEstrategia(base);
    expect(e.cenario).toBe("No website");
    expect(e.angulo).toContain("Instagram is active — position the website as the complement that captures searchers, never as a replacement for the social network.");


    expect(e.ganchos.join(" ")).not.toContain("Faltas concretas");
    expect(e.ganchos.join(" ")).not.toContain("whatsapp");
    expect(e.objecoes.length).toBeGreaterThan(0);
  });

  it("next step follows the vocabulary of prospecting_candidates.status", () => {
    for (const status of ["new", "queued", "sending"]) {
      expect(montarEstrategia({ ...base, status }).proximoPasso).toMatch(/^Generate the outreach preview, review it in your tone and send it over WhatsApp; when they reply, continue with the strategy above\./);
    }
    expect(montarEstrategia({ ...base, status: "sent" }).proximoPasso).toMatch(/^Lead contacted without reply:/);

    expect(montarEstrategia({ ...base, status: "" }).proximoPasso).toBe("");

    for (const status of ["skipped", "failed"]) {
      expect(montarEstrategia({ ...base, status }).proximoPasso).toBe("");
    }
  });

  it("off-air opens as a courtesy notice", () => {
    const e = montarEstrategia({ ...base, classe: "fora-do-ar" });
    expect(e.cenario).toBe("Website down");
    expect(e.angulo).toContain("Open with a courtesy WARNING (it creates gratitude, doesn't feel like a sale) and offer to rebuild it fast.");
  });

  it("site-ok without automation is low priority no objections", () => {
    const e = montarEstrategia({ ...base, classe: "site-ok" });
    expect(e.cenario).toBe("Site OK");
    expect(e.objecoes).toEqual([]);
  });

  it("site-ok with high volume and automation becomes a pain in service", () => {
    const e = montarEstrategia({ ...base, classe: "site-ok", ofertas: ["automacao_crm"] });
    expect(e.cenario).toBe("Site OK, high demand");
    expect(e.angulo).toContain("support — unanswered messages");
  });

  it("default without offers behaves like a website", () => {
    const e = montarEstrategia({ ...base, ofertas: [] });
    expect(e.cenario).toBe("No website");
  });

  it("follow-up counts new element and does not repeat argument", () => {
    const e = montarEstrategia({ ...base, status: "contatado", followUpsEnviados: 2 });
    expect(e.proximoPasso).toContain("2 follow-up");
    expect(e.proximoPasso).toContain("a NEW element");
  });

  it("vocabulary by niche with fallback", () => {
    expect(vocabularioDoNicho("Clínica de Estética")).toBe("patient scheduling");
    expect(vocabularioDoNicho("RESTAURANTE")).toBe("reservations and orders");
    expect(vocabularioDoNicho("nicho estranho")).toContain("nicho estranho");
    expect(normalizarNicho("Clínica")).toBe("clinica");
  });

  it("score mirrors the formula with motive", () => {
    expect(pontuarCandidato(5.0, 120, "sem-site")).toEqual({
      valor: 100,
      motivo: "high rating + review volume",
    });
    expect(pontuarCandidato(4.0, 0, "site-ok").valor).toBe(10);

    const auto = pontuarCandidato(4.2, 150, "site-ok", "automacao_crm");
    expect(auto.valor).toBe(8 + 60 + 14);
    expect(pontuarCandidato(null, null, "agregador").motivo).toContain("no website of their own");
  });

  it("provisional does not generate an angle, is not cited and weighs neutral", () => {
    const e = montarEstrategia({ ...base, classe: "fora-do-ar", provisorio: true });
    expect(e.cenario).toBe("Verification pending");
    expect(e.ganchos).toEqual([]);
    const dataLocal = montarDadosDeAbordagem(
      { name: "Vitta", category: "Estética", address: "Rua X", website: "https://x.com", rating: 5, socials: [] },
      { classe: "fora-do-ar", problemas: ["fora-do-ar"], conteudo_resumo: "x", provisorio: true, verificado_em: "2026-10-10T12:00:00.000Z" },
    );
    expect(dataLocal["Audit"]).toBeUndefined();
    const score = pontuarCandidato(5.0, 120, "fora-do-ar", "site", true);
    expect(score.valor).toBe(40 + 30 + 18);
    expect(score.motivo).toContain("verification pending");
  });

  it("not measured does not generate an angle, is not quoted and weighs neutral", () => {
    const e = montarEstrategia({ ...base, classe: "nao-medido", problemas: ["medicao-bloqueada"] });
    expect(e.cenario).toBe("Website not measured");
    expect(e.ganchos).toEqual([]);
    expect(e.objecoes).toEqual([]);
    expect(e.angulo).toContain("We couldn't open the site from here (our automated access was blocked or the network is unstable), so there's NO measured fault to mention.");
    const dataLocal = montarDadosDeAbordagem(
      { name: "Vitta", category: "Estética", address: "Rua X", website: "https://x.com", rating: 5, socials: [] },
      {
        classe: "nao-medido",
        problemas: ["medicao-bloqueada"],
        conteudo_resumo: "Title: Vitta",
        provisorio: false,
        verificado_em: "2026-10-10T12:00:00.000Z",
      },
    );

    expect(dataLocal["Audit"]).toBeUndefined();
    expect(dataLocal["Details"]).toBeUndefined();
    const score = pontuarCandidato(5.0, 120, "nao-medido", "site");
    expect(score.valor).toBe(40 + 30 + 18);
    expect(score.motivo).not.toContain("website with problems");
    expect(pontuarCandidato(null, null, "nao-medido").motivo).toBe("website not measured");
  });

  it("labels cover all classes and items (Record closed)", () => {
    for (const classValue of [
      "agregador",
      "sem-site",
      "site-ok",
      "site-ruim",
      "ssl-invalido",
      "fora-do-ar",
      "nao-medido",
    ] as const) {
      expect(rotuloDaClasse(classValue, (s) => s).length).toBeGreaterThan(0);
    }
    for (const item of ["whatsapp", "tel", "mailto", "social", "mapa", "fotos", "titulo", "description", "favicon"] as const) {
      expect(rotuloDoItem(item, (s) => s).length).toBeGreaterThan(0);
    }
  });

  it("approach data maintains the 6 sending fields + audit", () => {
    const dataLocal = montarDadosDeAbordagem(
      { name: "Vitta", category: "Estética", address: "Rua X", website: "https://x.com", rating: 5, socials: ["https://instagram.com/x"] },
      { classe: "fora-do-ar", problemas: ["fora-do-ar"], conteudo_resumo: "Title: Vitta", provisorio: false, verificado_em: "2026-10-10T12:00:00.000Z" },
    );
    expect(dataLocal["Company"]).toBe("Vitta");
    expect(dataLocal["Website"]).toBe("https://x.com");
    expect(dataLocal["Audit"]).toContain("Website down");
    expect(dataLocal["Audit"]).toContain("checked on 10/10/2026");
    expect(dataLocal["Details"]).toBe("Title: Vitta");
    const withoutSite = montarDadosDeAbordagem(
      { name: "V", category: null, address: null, website: null, rating: null, socials: [] },
      null,
    );
    expect(withoutSite["Audit"]).toBeUndefined();
    expect(instrucaoDeAbordagemFria("Oi", "Q").length).toBeGreaterThan("Oi".length);
  });

  it("Default offers for website and new actions validate", () => {
    expect(ofertasDaCampanhaSchema.parse(undefined)).toEqual(["site"]);
    expect(
      prospectingInputSchema.safeParse({ action: "reanalisar_site", id: "00000000-0000-4000-8000-000000000001", candidate_ids: [] }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        action: "reanalisar_site",
        id: "00000000-0000-4000-8000-000000000001",
        candidate_ids: ["00000000-0000-4000-8000-000000000002"],
      }).success,
    ).toBe(true);
    expect(
      prospectingInputSchema.safeParse({
        action: "prever_abordagem",
        id: "00000000-0000-4000-8000-000000000001",
        candidate_id: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(true);
    const cfg = campaignConfigSchema.parse({
      agent_id: "00000000-0000-4000-8000-000000000003",
      channel_session_id: "00000000-0000-4000-8000-000000000004",
      pipeline_id: "00000000-0000-4000-8000-000000000005",
      stage_id: "00000000-0000-4000-8000-000000000006",
      qualified_stage_id: "00000000-0000-4000-8000-000000000007",
      instruction: "0123456789",
      qualification: "0123456789",
      daily_limit: 10,
      interval_minutes: 15,
      legal_basis_ref: "LIA",
    });
    expect(cfg.ofertas).toEqual(["site"]);
  });

  it("empty voice does not change the instruction; with voice, add the block", () => {
    const withoutVoice = instrucaoDeAbordagemFria("Oi", "Q");
    expect(instrucaoDeAbordagemFria("Oi", "Q", "")).toBe(withoutVoice);
    const withVoice = instrucaoDeAbordagemFria("Oi", "Q", "Quem envia:\n- Nome: Ana");
    expect(withVoice.startsWith(withoutVoice)).toBe(true);
    expect(withVoice).toContain("Ana");
  });

  it("Vocabulary overwrite wins without breaking the default", () => {
    const e = montarEstrategia({ ...base, sobrescritaVocabulario: { clinica: "convênios" } });
    expect(e.angulo).toContain("convênios");
    const without = montarEstrategia(base);
    expect(without.angulo).toContain("Every search with no result is patient scheduling going to the competitor who shows up.");
  });
});

describe("the strategy goes to the agent without loading third-party content", () => {
  const COMPANY = "Clínica Vitta";
  const ADDRESS = "Rua das Flores, 123 — Centro";
  const CONTENT = "Promoção imperdível de verão";
  const data = {
    name: COMPANY,
    category: "Estética",
    address: ADDRESS,
    website: "https://vitta.test",
    rating: 4.8,
    reviews: 120,
    socials: [] as string[],
  };
  const site = {
    classe: "fora-do-ar" as const,
    problemas: ["fora-do-ar"],
    checklist: { tem: [], falta: [] },
    conteudo_resumo: CONTENT,
    provisorio: false,
    verificado_em: "2026-10-10T12:00:00.000Z",
  };

  it("D) neither the strategy block nor the instruction carries content published by a third party", () => {
    const strategy = estrategiaDoCandidato(data, site, {
      ofertas: ["site"],
      nicho: "clínica",
      status: "new",
    });
    const block = blocoDeEstrategiaParaAgente(strategy);
    const instruction = instrucaoDeAbordagemFria(
      "Instrução do operador",
      "Qualificação",
      undefined,
      strategy,
    );
    for (const sentinela of [COMPANY, ADDRESS, CONTENT]) {
      expect(block, `"${sentinela}" é conteúdo de terceiro e não pertence ao system`).not.toContain(
        sentinela,
      );
      expect(instruction).not.toContain(sentinela);
    }

    expect(block).toContain(strategy.cenario);
    expect(instruction).toContain(strategy.angulo);
  });

  it("the block does not raise objections and respects the 900 character ceiling", () => {
    const strategy = estrategiaDoCandidato(data, site, {
      ofertas: ["site"],
      nicho: "clínica",
      status: "new",
    });
    const short = blocoDeEstrategiaParaAgente({
      ...strategy,
      ganchos: [],
      objecoes: [{ objecao: "OBJECAO-SENTINELA", resposta: "RESPOSTA-SENTINELA" }],
    });
    expect(short).not.toContain("OBJECAO-SENTINELA");
    expect(short).not.toContain("RESPOSTA-SENTINELA");
    const long = blocoDeEstrategiaParaAgente({
      ...strategy,
      ganchos: Array.from({ length: 40 }, (_, i) => `gancho longo número ${i} com bastante texto`),
    });
    expect(long.length).toBeLessThanOrEqual(900);
  });

  it("without strategy, the instruction is byte by byte as before (the screen×send pair does not feel)", () => {
    const base = instrucaoDeAbordagemFria("Oi", "Q", "Quem envia:\n- Nome: Ana");
    expect(instrucaoDeAbordagemFria("Oi", "Q", "Quem envia:\n- Nome: Ana", null)).toBe(base);
    expect(instrucaoDeAbordagemFria("Oi", "Q", "Quem envia:\n- Nome: Ana", undefined)).toBe(base);
  });

  it("with strategy, the block SUMPS to the instruction and preserves the seller's voice", () => {
    const strategy = estrategiaDoCandidato(data, site, {
      ofertas: ["site"],
      nicho: "clínica",
      status: "new",
    });
    const withStrategy = instrucaoDeAbordagemFria(
      "Instrução do operador",
      "Qualificação",
      "Voz do vendedor",
      strategy,
    );
    expect(withStrategy).toContain("Voz do vendedor");
    expect(withStrategy).toContain(strategy.cenario);
    expect(withStrategy.startsWith(instrucaoDeAbordagemFria("Instrução do operador", "Qualificação", "Voz do vendedor"))).toBe(
      true,
    );
  });
});
