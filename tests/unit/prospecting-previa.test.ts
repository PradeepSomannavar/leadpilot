import { describe, expect, it } from "vitest";
import {
  chaveDaAuditoria,
  gravarPrevia,
  previaValida,
  type PreviaSalva,
} from "@/lib/prospecting/previa";
import type { SiteEnrichment } from "@/lib/prospecting/site-classify";

const ORG = "99999999-9999-4999-8999-999999999999";
const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
const CANDIDATE = "33333333-3333-4333-8333-333333333333";

const DEFINITIVE_SITE: SiteEnrichment = {
  ver: 1,
  classe: "fora-do-ar",
  problemas: ["fora-do-ar"],
  checklist: { tem: [], falta: [] },
  final_url: null,
  http_status: null,
  tempo_ms: 120,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: "2026-10-10T12:00:00.000Z",
  provisorio: false,
  tentativas: 0,
};

function preview(baseada_in: string, text = "Olá, tudo bem?"): PreviaSalva {
  return { texto: text, baseada_em: baseada_in, gerada_em: "2026-10-11T09:00:00.000Z", agente_id: "11111111-1111-4111-8111-111111111111" };
}

describe("preview saved: audit key is stable", () => {
  it("A) the RECORDED verdict anchors the key in the measurement, never at the moment of reading", () => {
    const key = chaveDaAuditoria({ website: "https://vitta.test", site: DEFINITIVE_SITE });
    expect(key).toContain(DEFINITIVE_SITE.verificado_em);
    expect(key).toContain("fora-do-ar");
  });

  it("A) the DERIVATIVE verdict is anchored in the CLASS — never at the moment of reading", () => {
    const key = chaveDaAuditoria({ website: null, site: null });
    expect(key).toContain("sem-site");

    expect(key, "a chave derivada não pode carregar um timestamp volátil").not.toMatch(
      /\d{4}-\d{2}-\d{2}T/,
    );
    expect(chaveDaAuditoria({ website: null, site: null })).toBe(key);
  });

  it("A) without your own website and without a website, there is no key (still awaiting audit)", () => {
    expect(chaveDaAuditoria({ website: "https://vitta.test", site: null })).toBeNull();
  });

  it("A) preview of an OLD measurement is invalid (site has been re-audited)", () => {
    const data = { website: "https://vitta.test", site: DEFINITIVE_SITE };
    const current = chaveDaAuditoria(data)!;
    expect(previaValida({ ...data, previa: preview(current) })).not.toBeNull();
    expect(
      previaValida({ ...data, previa: preview("fora-do-ar@2020-01-01T00:00:00.000Z") }),
    ).toBeNull();
  });

  it("A) without prior notice, or with a malformed prior notice, nothing is returned", () => {
    expect(previaValida({ website: "https://x.test", site: DEFINITIVE_SITE })).toBeNull();
    expect(
      previaValida({
        website: "https://x.test",
        site: DEFINITIVE_SITE,
        previa: { texto: "" } as never,
      }),
    ).toBeNull();
  });
});

describe("recordPrevia: ONE-key merge, with sort filter", () => {
  it("B) filters by organization and DOES NOT take the organization's lock", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db = {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return { rows: [] };
      },
    };
    await gravarPrevia(db as never, {
      organizationId: ORG,
      campaignId: CAMPAIGN,
      candidateId: CANDIDATE,
      previa: preview("fora-do-ar@2026-10-10T12:00:00.000Z"),
    });

    const { sql, params } = calls[0]!;
    expect(sql).toMatch(/update prospecting_candidates/);
    expect(sql, "o filtro de organização é obrigatório").toMatch(/organization_id\s*=\s*\$\d/);
    expect(sql, "filtra também pela campanha").toMatch(/campaign_id\s*=\s*\$\d/);
    expect(sql, "merge de UMA chave (data || jsonb_build_object)").toMatch(
      /\|\|\s*jsonb_build_object\(/,
    );
    expect(sql, "a prévia não toma o lock da organização").not.toMatch(
      /for update|pg_advisory|withProspectingLock/i,
    );
    expect(params).toContain(ORG);
    expect(params).toContain(CAMPAIGN);
    expect(params).toContain(CANDIDATE);
    expect(
      params?.some((p) => typeof p === "string" && p.includes('"baseada_em"')),
      "a prévia vai serializada como jsonb",
    ).toBe(true);
  });
});
