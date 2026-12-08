import { describe, expect, it } from "vitest";
import { requireLocalDatabase, requireLocalHttp } from "./seguranca";
import { requireSourceLan } from "./preparar-fonte-loja";
import { sceneKey, storyId, readStories, recipes, caseProgression, requireScreenshotVersion } from "./receitas-jornadas";

describe("reproducible journey recipes", () => {
  it("covers every scene and its exclusive photo without depending on ignored output", () => {
    const stories = readStories();
    expect(recipes).toHaveLength(stories.length);
    const keys: string[] = [], ids: string[] = [];
    for (const h of stories) {
      const r = recipes.find((x) => x.jornada === h.id)!;
      expect(r.cenas.map((c) => c.id)).toEqual(h.cenas.map((c) => c.id));
      expect(new Set(r.cenas.map((c) => c.superficie)).size).toBeGreaterThan(1);
      for (const c of h.cenas) {
        const key = sceneKey(h.id, c.id);
        expect(c.captura).toBe(key); keys.push(key);
      }
      for (let i = 1; i <= 6; i++) ids.push(storyId(h.id, i));
    }
    expect(keys).toHaveLength(120);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("the information request precedes the response and human handoff", () => {
    const change = recipes.find((r) => r.jornada === "e-commerce-troca-tamanho")!;
    expect(change.cenas[2]!.acao_humana).toBe("need_lead_info");
    expect(caseProgression(change, 2)).toMatchObject({ status: "awaiting_human", fechado: false, eventos: [] });
    const continuation = caseProgression(change, 3);
    expect(continuation).toMatchObject({ status: "escalated", fechado: true });
    expect(continuation.eventos.map((e) => [e.kind, e.human_action])).toEqual([
      ["human_replied", "need_lead_info"], ["lead_asked", undefined], ["lead_provided", undefined],
      ["human_replied", "escalate"], ["escalated", undefined],
    ]);
    const support = recipes.find((r) => r.jornada === "infoprodutos-acesso")!;
    expect(caseProgression(support, 3)).toMatchObject({ status: "awaiting_lead", fechado: false });
    const withoutQuestion = structuredClone(change);
    delete withoutQuestion.cenas[2]!.acao_humana;
    expect(() => caseProgression(withoutQuestion, 3)).toThrow(/sem pergunta/);
  });
  it("the task only ends where the narrative declares verification complete", () => {
    const stories = readStories();
    const completed: string[] = [];
    for (const r of recipes) {
      let hasTask = false;
      for (const [i, scene] of r.cenas.entries()) {
        hasTask ||= scene.superficie === "tarefa";
        if (!hasTask) continue;
        expect(scene.tarefa_status).toBeDefined();
        const narrative = stories.find((h) => h.id === r.jornada)!.cenas[i]!.operacao;
        if (/tarefa é concluída|conclui a tarefa/.test(narrative)) {
          expect(scene.tarefa_status).toBe("done"); completed.push(r.jornada);
        } else expect(["pending", "in_progress"]).toContain(scene.tarefa_status);
      }
    }
    expect(completed.sort()).toEqual(["advocacia-documentos", "consorcio-cadastro", "contabilidade-documentos-mensais"]);
  });
  it("does not fabricate provenance when the application version is unknown", () => {
    for (const value of [undefined, "", "  ", "v"]) expect(() => requireScreenshotVersion(value)).toThrow("CURSO_VERSAO_FOTOS");
    expect(requireScreenshotVersion(" v1.89.0 ")).toBe("1.89.0");
  });
  it("rejects remote destinations and parameter redirection without exposing URLs", () => {
    for (const url of ["https://localhost", "http://localhost.evil.test", "http://user:secret@localhost", "http://localhost/?host=evil", "http://localhost/caminho", "http://10.0.2.2:5432", "http://hg-vps"]) {
      expect(() => requireLocalHttp(url)).toThrow(/local/);
    }
    expect(requireLocalHttp("http://127.0.0.1:3460")).toBe("http://127.0.0.1:3460");
    expect(() => requireLocalDatabase("postgres://localhost/db?host=remote")).toThrow();
  });
  it("the source only accepts an explicit LAN IP without relaxing the local administration boundary", () => {
    for (const host of [undefined, "localhost", "127.0.0.1", "8.8.8.8", "10.0.2.2.evil.test", "169.254.169.254", "172.32.0.1"]) {
      expect(() => requireSourceLan(host)).toThrow();
    }
    expect(requireSourceLan("10.0.2.2")).toBe("10.0.2.2");
    expect(requireSourceLan("172.16.0.2")).toBe("172.16.0.2");
    expect(() => requireLocalDatabase("postgres://10.0.2.2/db")).toThrow();
  });
  it("allows importing the capturer and helpers without accounts or connections", async () => {
    const capturer = await import("./capturar");
    const seed = await import("./semear-demonstracao");
    expect(capturer.measure).toBeTypeOf("function");
    expect(seed.seedBase).toBeTypeOf("function");
  });
});
