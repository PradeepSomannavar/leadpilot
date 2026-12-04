import { describe, expect, it } from "vitest";

import {
  inicioDoPeriodo,
  lerDiagnosticoGoogle,
  lerFiltros,
  lerHistorico,
  rotuloDoEvento,
  situacaoDaLinha,
} from "@/lib/conversoes/historico";

const STAGE = "11111111-1111-4111-8111-111111111111";


function adminGravador(responses: Record<string, unknown>) {
  const calls: Array<{ tabela: string; metodo: string; args: unknown[] }> = [];
  return {
    chamadas: calls,
    admin: {
      from(table: string) {
        const q: Record<string, unknown> = {};
        const record =
          (metodo: string) =>
          (...args: unknown[]) => {
            calls.push({ tabela: table, metodo, args });
            return q;
          };
        for (const m of ["select", "eq", "gte", "in", "not", "ilike", "order", "range", "limit"])
          q[m] = record(m);
        const answer = responses[table] ?? { data: [], error: null, count: 0 };
        q.maybeSingle = async () => answer;
        q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok);
        return q;
      },
    },
  };
}

describe("history filters coming from the URL", () => {
  it("unknown value falls into the pattern and the search misses what is not text", () => {
    expect(
      lerFiltros({
        periodo: "ano",
        situacao: "tudo",
        evento: "DROP TABLE",
        plataforma: "tiktok",
        busca: "Maria%'); --",
        pagina: "-3",
      }),
    ).toEqual({
      periodo: "30d",
      situacao: "todas",
      evento: "",
      plataforma: "",
      busca: "Maria --",
      pagina: 1,
    });
  });
  it("accepts ledger events", () => {
    expect(lerFiltros({ evento: `Etapa:${STAGE}` }).evento).toBe(`Etapa:${STAGE}`);
    expect(lerFiltros({ evento: "QualifiedLead" }).evento).toBe("QualifiedLead");
  });
});

describe("one line situation", () => {
  it("separates what awaits the platform from what awaits the person", () => {
    expect(situacaoDaLinha("sent", null)).toBe("entregue");
    expect(situacaoDaLinha("error", "recusado_pela_plataforma")).toBe("falha");
    expect(situacaoDaLinha("skipped", "aguardando_processamento")).toBe("aguardando");
    expect(situacaoDaLinha("skipped", "sem_valor")).toBe("nao_enviado");
  });
  it("period relative to now", () => {
    const now = new Date("2026-09-27T12:00:00Z");
    expect(inicioDoPeriodo("24h", now)).toBe("2026-09-26T12:00:00.000Z");
    expect(inicioDoPeriodo("7d", now)).toBe("2026-09-20T12:00:00.000Z");
    expect(inicioDoPeriodo("tudo", now)).toBeNull();
  });
  it("event label uses rule name", () => {
    const rules = [{ eventName: `Etapa:${STAGE}`, label: "Quote sent" }];
    expect(rotuloDoEvento("Purchase", rules)).toBe("Purchase");
    expect(rotuloDoEvento(`Etapa:${STAGE}`, rules)).toBe("Quote sent");
    expect(rotuloDoEvento("QualifiedLead", [])).toBe("Qualified lead");
  });
});

describe("reading history", () => {
  it("always filters the organization and applies each chosen filter", async () => {
    const { admin, chamadas: calls } = adminGravador({
      ad_conversion_dispatches: {
        data: [
          {
            id: "d1",
            lead_id: "l1",
            platform: "google_ads",
            event_name: "Purchase",
            status: "sent",
            reason: null,
            detail: null,
            event_id: "l1:Purchase",
            remote_request_id: "req",
            google_action_id: null,
            value_cents: 1000,
            currency: "BRL",
            event_occurred_at: null,
            attempted_at: "2026-09-27T10:00:00Z",
            crm_leads: { title: "Maria" },
          },
        ],
        error: null,
        count: 51,
      },
    });
    const r = await lerHistorico(
      admin as never,
      "org",
      lerFiltros({ situacao: "falha", plataforma: "google_ads", busca: "Maria", pagina: "2" }),
      new Date("2026-09-27T12:00:00Z"),
    );
    expect(r.total).toBe(51);
    expect(r.linhas[0]).toMatchObject({ tituloDoLead: "Maria", eventoId: "l1:Purchase" });
    const eq = calls.filter((c) => c.metodo === "eq").map((c) => c.args);
    expect(eq).toContainEqual(["organization_id", "org"]);
    expect(eq).toContainEqual(["crm_leads.organization_id", "org"]);
    expect(eq).toContainEqual(["status", "error"]);
    expect(eq).toContainEqual(["platform", "google_ads"]);
    expect(calls).toContainEqual(
      expect.objectContaining({ metodo: "ilike", args: ["crm_leads.title", "%Maria%"] }),
    );
    expect(calls).toContainEqual(expect.objectContaining({ metodo: "range", args: [50, 99] }));
  });
  it("read failure throws (the screen shows the warning, not a lying empty list)", async () => {
    const { admin } = adminGravador({
      ad_conversion_dispatches: { data: null, error: { message: "x" }, count: null },
    });
    await expect(lerHistorico(admin as never, "org", lerFiltros({}))).rejects.toThrow();
  });
});

describe("Google diagnostics", () => {
  const base = {
    instalacaoConfigurada: true,
    habilitada: true,
    temRefreshToken: true,
    customerId: "1234567890",
    temAcaoDeVenda: true,
    etapasAbertas: 4,
  };
  it("reading failure never becomes a healthy diagnosis", async () => {
    const { admin } = adminGravador({
      ad_conversion_dispatches: { data: null, error: { message: "unavailable" }, count: null },
    });
    await expect(lerDiagnosticoGoogle(admin as never, "org", base)).rejects.toThrow(
      "Couldn't read the conversions diagnosis.",
    );
  });
  it("installation without credentials is the first problem, and tells you what to configure", async () => {
    const { admin } = adminGravador({});
    const items = await lerDiagnosticoGoogle(admin as never, "org", {
      ...base,
      instalacaoConfigurada: false,
    });
    expect(items[0]).toMatchObject({ chave: "conexao", saude: "problema" });
    expect(items[0]!.detalhe).toContain("GOOGLE_ADS_OAUTH_CLIENT_ID");
  });
  it("last old submission and recent failures light up the right cards", async () => {
    const { admin } = adminGravador({
      ad_conversion_dispatches: { data: { attempted_at: "2026-09-01T00:00:00Z" }, error: null, count: 2 },
      google_ads_conversion_rules: { data: [], error: null },
    });
    const items = await lerDiagnosticoGoogle(
      admin as never,
      "org",
      base,
      new Date("2026-09-27T00:00:00Z"),
    );
    const by = Object.fromEntries(items.map((i) => [i.chave, i]));
    expect(by.conexao!.saude).toBe("ok");
    expect(by.chegando).toMatchObject({ saude: "atencao", detalhe: expect.stringContaining("26 days ago") });
    expect(by.falhas!.saude).toBe("problema");
    expect(by.cobertura!.titulo).toContain("1 of 5");
  });
});
