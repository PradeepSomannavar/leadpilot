import { describe, expect, it, vi } from "vitest";
import { criarRecuperadorDeEvidencias, consultaDaCandidata } from "./recuperar-evidencias";
import { criarEvidenciasComerciaisDoTurno } from "./evidencias-comerciais";
import { createLogger } from "../../obs/logger";

describe("supplementary retrieval before the reviewer", () => {
  it("queries the cited offer, preserves conditions and uses only server org/sources", async () => {
    const policy = "Demonstração gratuita: uma sessão de 15 minutos; equipe confirma a vaga.";
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          chunk_id: "politica",
          knowledge_source_id: "fonte-aprovada",
          content: policy,
        },
        { chunk_id: "intruso", knowledge_source_id: "outra-fonte", content: "Tudo grátis" },
      ],
    });
    const e = criarEvidenciasComerciaisDoTurno(["fonte-aprovada"]);
    const retrieve = criarRecuperadorDeEvidencias(
      { query },
      {
        tenantId: "org-do-servidor",
        fontes: ["fonte-aprovada"],
        registrar: e.registrarConhecimento,
        log: createLogger(),
      },
    );
    await retrieve("Temos demonstração gratuita. Qual período prefere?");
    const [sql, parameters] = query.mock.calls[0]!;
    expect(parameters).toEqual([
      "org-do-servidor",
      ["fonte-aprovada"],
      "demonstração OR gratuita OR qual OR período OR prefere",
    ]);
    expect(sql).toContain("c.organization_id = $1");
    expect(sql).toContain("s.organization_id = c.organization_id");
    expect(sql).toContain("s.is_active and s.status = 'ready'");
    expect(sql).toContain("c.kb_version_id = s.active_kb_version_id");
    expect(sql).toMatch(/limit 5\b/);
    expect(sql).not.toContain("demonstração gratuita");
    expect(e.ler()[0]?.conteudo).toBe(policy);
    expect(e.ler()).toHaveLength(1);
  });

  it("deduplicates even in parallel and limits reformulation queries", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const record = vi.fn();
    const retrieve = criarRecuperadorDeEvidencias(
      { query },
      {
        tenantId: "org",
        fontes: ["fonte"],
        registrar: record,
        log: createLogger(),
      },
    );
    await Promise.all([retrieve("demonstração gratuita"), retrieve("demonstração gratuita")]);
    for (let i = 0; i < 8; i++) await retrieve(`oferta ${String.fromCharCode(97 + i).repeat(4)}`);
    expect(query).toHaveBeenCalledTimes(4);
    expect(record).toHaveBeenCalledTimes(4);
  });

  it("without a source or with only a greeting, does not query; failures preserve the collector without inventing proof", async () => {
    const query = vi.fn().mockRejectedValue(new Error("falha com texto privado"));
    const record = vi.fn();
    const warn = vi.fn();
    const log = { warn, info: vi.fn() } as unknown as ReturnType<typeof createLogger>;
    await criarRecuperadorDeEvidencias(
      { query },
      { tenantId: "org", fontes: [], registrar: record, log },
    )("Oferta grátis");
    const retrieve = criarRecuperadorDeEvidencias(
      { query },
      { tenantId: "org", fontes: ["fonte"], registrar: record, log },
    );
    await retrieve("Olá, bom dia!");
    expect(query).not.toHaveBeenCalled();
    await expect(retrieve("demonstração gratuita")).resolves.toBeUndefined();
    expect(record).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("texto privado");
    expect(consultaDaCandidata("x ".repeat(3000))).toBe("");
  });

  it("preserves NFC accents without turning accented greetings into searches", () => {
    expect(consultaDaCandidata("Temos matrícula grátis no período de demonstração")).toBe(
      "matrícula OR grátis OR período OR demonstração",
    );
    expect(consultaDaCandidata("matrícula".normalize("NFD"))).toBe("matrícula");
    expect(consultaDaCandidata("Olá, você não? Bom dia!")).toBe("");
  });
});
