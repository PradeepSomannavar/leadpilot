import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const DIR = path.join(process.cwd(), "docs", "architecture");

interface Map {
  schema_version?: number;
  lanes?: Array<{ id: string; label: string }>;
  mainPath?: string[];
  nodes?: Array<{ id: string; lane: string; label: string }>;
  edges?: Array<{ id: string; from: string; to: string; label?: string }>;
}

const files = fs
  .readdirSync(DIR)





  .filter((f) => f.endsWith(".json"))
  .sort();

const PLANTA_WITH_ORFAOS = new Set(["crm-vivo.architecture.json"]);

describe("architecture maps — internal coherence", () => {
  it("Is there a map to check (vacuity guard)", () => {


    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s is valid JSON with nodes and edges", (name) => {
    const bruto = fs.readFileSync(path.join(DIR, name), "utf8");
    const m = JSON.parse(bruto) as Map;
    expect(Array.isArray(m.nodes), `${name} sem nodes`).toBe(true);
    expect(Array.isArray(m.edges), `${name} sem edges`).toBe(true);
    expect(m.nodes!.length, `${name} sem nenhuma peça`).toBeGreaterThan(0);
  });

  it.each(files)("%s: every edge connects existing ids", (name) => {
    const m = JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")) as Map;
    const ids = new Set(m.nodes!.map((n) => n.id));
    const broken = (m.edges ?? [])
      .flatMap((e) => [
        ids.has(e.from) ? null : `${e.id}: from="${e.from}"`,
        ids.has(e.to) ? null : `${e.id}: to="${e.to}"`,
      ])
      .filter((x): x is string => x !== null);
    expect(broken, `${name} tem aresta para id inexistente`).toEqual([]);
  });

  it.each(files)("%s: every node is in a declared lane", (name) => {
    const m = JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")) as Map;
    const lanes = new Set((m.lanes ?? []).map((l) => l.id));
    const out = m.nodes!.filter((n) => !lanes.has(n.lane)).map((n) => `${n.id}→${n.lane}`);
    expect(out, `${name} tem node em lane inexistente`).toEqual([]);
  });

  it.each(files)("%s: mainPath only quotes ids that exist", (name) => {
    const m = JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")) as Map;
    const ids = new Set(m.nodes!.map((n) => n.id));
    const mortos = (m.mainPath ?? []).filter((id) => !ids.has(id));
    expect(mortos, `${name} tem mainPath citando id morto`).toEqual([]);
  });

  it.each(files)("%s: no pieces are islands — DoD 13 asks for ≥1 edge", (name) => {
    const m = JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")) as Map;
    const linked = new Set((m.edges ?? []).flatMap((e) => [e.from, e.to]));
    const orfaos = m.nodes!.filter((n) => !linked.has(n.id)).map((n) => n.id);
    if (PLANTA_WITH_ORFAOS.has(name)) {


      expect(orfaos.length, `${name}: órfãos aumentaram além do congelado`).toBeLessThanOrEqual(4);
      return;
    }
    expect(orfaos, `${name} tem peça sem nenhuma ligação`).toEqual([]);
  });

  it("the own brand is on the map, and no part of it is an island", () => {
    const m = JSON.parse(
      fs.readFileSync(path.join(DIR, "marca-propria.architecture.json"), "utf8"),
    ) as Map;
    const degree = (id: string) =>
      (m.edges ?? []).filter((e) => e.from === id || e.to === id).length;
    for (const peca of [
      "platformbranding",
      "orgbranding",
      "resolver",
      "saida",
      "layout",
      "iconroute",
      "marcaemails",
      "pdf",
    ]) {
      expect(
        degree(peca),
        `${peca} com menos de 2 arestas — é ilha pelo invariante 1`,
      ).toBeGreaterThanOrEqual(2);
    }
    const doPdf = (m.edges ?? []).filter((e) => e.from === "pdf" || e.to === "pdf");
    expect(
      doPdf.filter((e) => e.from === "saida" || e.to === "saida"),
      "alguém ligou o PDF de LGPD ao resolvedor de marca. Isso nomearia o revendedor " +
        "(que é OPERADOR) como controlador num documento que responde a direito legal do " +
        "titular. A não-ligação é a decisão — está no card vermelho do próprio mapa.\n",
    ).toEqual([]);
  });

  it("clients through the diary is on the map, and no part of it is an island", () => {
    const m = JSON.parse(
      fs.readFileSync(path.join(DIR, "crm-vivo.architecture.json"), "utf8"),
    ) as Map;
    const degree = (id: string) =>
      (m.edges ?? []).filter((e) => e.from === id || e.to === id).length;
    for (const peca of ["interruptorcliente", "promocaocliente", "auditoria", "telaauditoria"]) {
      expect(degree(peca), `${peca} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
    expect(
      (m.edges ?? []).filter((e) => e.from === "auditoria").map((e) => e.to),
      "api_audit_log sem nenhuma aresta de SAÍDA: a feature registra e ninguém lê",
    ).toContain("telaauditoria");
  });

  it("the friction index is on the map, and with more than two edges", () => {


    const m = JSON.parse(
      fs.readFileSync(path.join(DIR, "indice-de-atrito.architecture.json"), "utf8"),
    ) as Map;
    const degree = (id: string) =>
      (m.edges ?? []).filter((e) => e.from === id || e.to === id).length;
    for (const peca of ["demandas", "fnatrito", "libradar", "toolradar", "inbox", "rotalead", "crmleads"]) {
      expect(degree(peca), `${peca} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
  });

  it("the dealer's charge is on the map: no part is an island and every mirror exists", () => {
    type InWithMirror = { id: string; lane: string; label: string; espelho?: string };
    const read = (name: string) =>
      JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")) as {
        nodes: InWithMirror[];
        edges: NonNullable<Map["edges"]>;
      };
    const m = read("cobranca-do-revendedor.architecture.json");
    const degree = (id: string) => m.edges.filter((e) => e.from === id || e.to === id).length;
    for (const n of m.nodes) {
      expect(degree(n.id), `${n.id} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
    const espelhos = m.nodes.filter((n) => n.espelho !== undefined).map((n) => ({ id: n.id, alvo: n.espelho ?? "" }));
    for (const { id, alvo: target } of espelhos) {
      const [file = "", targetId = ""] = target.split("#");
      const other = read(file);
      expect(other.nodes.some((n) => n.id === targetId), `${id} espelha ${target}, que não existe mais`).toBe(true);
    }
    for (const map of ["recursos-opcionais", "teto-de-orcamento", "organizacoes-e-acesso", "central-avisos"]) {
      expect(
        espelhos.some((e) => e.alvo.startsWith(`${map}.architecture.json#`)),
        `nenhuma peça espelha ${map}`,
      ).toBe(true);
    }
    expect(m.nodes.some((n) => n.id === "eventLog"), "o event_log não tem mapa próprio: ele mora aqui").toBe(true);
    const league = (ofValue: string, to: string) => m.edges.some((e) => e.from === ofValue && e.to === to);
    expect(league("acaoModulo", "fnLiberar"), "desligar a chave não libera quem foi suspenso por cobrança").toBe(true);
    expect(league("fnLimite", "tetoPlano"), "o teto de IA do plano não sai da régua única de limites").toBe(true);
    expect(league("trgCanais", "rotasCanais"), "o limite de números não volta como mensagem para a tela").toBe(true);
  });

  it("the dealer's charge turns on the provider: the warning only wakes up the reading, and the reading decides", () => {
    const text = fs.readFileSync(path.join(DIR, "cobranca-do-revendedor.architecture.json"), "utf8");
    const m = JSON.parse(text) as { nodes: Array<{ id: string; lane: string }>; edges: NonNullable<Map["edges"]> };
    const league = (ofValue: string, to: string) => m.edges.some((e) => e.from === ofValue && e.to === to);
    expect(m.nodes.find((n) => n.id === "stripe")?.lane, "o provedor tem raia própria").toBe("provedor");
    for (const [ofValue, to, why] of [
      ["adaptador", "stripe", "o app não fala com o provedor"],
      ["stripe", "rotaWebhook", "o aviso do provedor não chega"],
      ["rotaWebhook", "eventLog", "o aviso não vira cobranca.sinal"],
      ["eventLog", "sinalHandler", "o sinal não tem consumidor (anti-pattern 3)"],
      ["sincronizar", "adaptador", "a decisão não vem da releitura"],
      ["cronCobranca", "sincronizar", "sem reconciliação, aviso perdido é dinheiro perdido"],
      ["sincronizar", "fnReativar", "quem paga não volta sozinho"],
      ["sincronizar", "itens", "o aviso da régua não chega à Central"],
      ["hub", "rotasCliente", "o suspenso não tem como pagar"],
    ] as const) {
      expect(league(ofValue, to), why).toBe(true);
    }
    expect(text, "o mapa ainda diz que a chave está travada").not.toMatch(/\b(?:MODULOS_AINDA_NAO_LIGAVEIS|MODULES_NOT_YET_ENABLEABLE)\b/);
  });

  it("Asaas comes in the same slot: recurring Pix and bill, warning with token that only wakes up reading", () => {
    const text = fs.readFileSync(path.join(DIR, "cobranca-do-revendedor.architecture.json"), "utf8");
    const m = JSON.parse(text) as { nodes: Array<{ id: string; lane: string }>; edges: NonNullable<Map["edges"]> };
    const league = (ofValue: string, to: string) => m.edges.some((e) => e.from === ofValue && e.to === to);
    expect(m.nodes.find((n) => n.id === "asaas")?.lane, "o Asaas não está na raia do provedor").toBe("provedor");
    for (const [ofValue, to, why] of [
      ["adaptador", "asaas", "o app não fala com o Asaas"],
      ["asaas", "rotaWebhook", "o aviso do Asaas não chega"],
      ["billing", "asaas", "a empresa não tem onde pagar por Pix ou boleto"],
      ["hub", "asaas", "o suspenso não paga a cobrança do Asaas"],
      ["telaConexao", "asaas", "o dono não tem onde conectar o Asaas"],
    ] as const) {
      expect(league(ofValue, to), why).toBe(true);
    }
    expect(text, "o card ainda diz que o Asaas é da PR 3b").not.toContain("Asaas (PR 3b)");
  });

  it("the suspension that suspends is on the map, and no part of it is an island", () => {
    const m = JSON.parse(
      fs.readFileSync(path.join(DIR, "suspensao-de-organizacao.architecture.json"), "utf8"),
    ) as Map;
    const degree = (id: string) => (m.edges ?? []).filter((e) => e.from === id || e.to === id).length;
    for (const n of m.nodes!) {
      expect(degree(n.id), `${n.id} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
    const league = (ofValue: string, to: string) => (m.edges ?? []).some((e) => e.from === ofValue && e.to === to);
    expect(league("fnReativar", "itemCentral"), "a reativação não deixa rastro para uma pessoa revisar").toBe(true);
    expect(league("central", "fila"), "o aviso de reativação não leva à Fila").toBe(true);
    expect(league("operante", "motor"), "a régua única não chega ao motor da IA").toBe(true);
  });

  it("Jev is on the roster map, with the loopback", () => {
    const m = JSON.parse(
      fs.readFileSync(path.join(DIR, "escalacao-ciclo-humano.architecture.json"), "utf8"),
    ) as Map;
    const edges = m.edges ?? [];
    const degree = (id: string) => edges.filter((e) => e.from === id || e.to === id).length;
    for (const peca of [
      "jev",
      "jevCartao",
      "jevRota",
      "jevConfig",
      "jevChave",
      "jevLlmCalls",
      "jevMetadata",
      "jevExecucoes",
      "jevManipulacao",
      "jevObservacoes",
      "jevPedidos",
      "jevFollowup",
    ]) {
      expect(degree(peca), `${peca} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
    const league = (ofValue: string, to: string) => edges.some((e) => e.from === ofValue && e.to === to);
    expect(league("jevMetadata", "jevRota"), "a concordância não chega à rota do cartão").toBe(true);
    expect(league("jevRota", "jevCartao"), "a rota do cartão não devolve nada à tela").toBe(true);

    expect(league("jevObservacoes", "jevRota"), "a concordância da manipulação não chega à rota do cartão").toBe(true);


    expect(league("jevPedidos", "jevObservacoes"), "os pedidos percebidos não chegam a jev_observacoes").toBe(true);


    expect(league("jevConfig", "jevFollowup"), "o estado da tarefa do follow-up não chega ao turno").toBe(true);
    expect(league("jevFollowup", "jevObservacoes"), "a resposta ao follow-up não chega a jev_observacoes").toBe(true);
  });

  it("Jev is on the shift map, next to the router, with the loopback", () => {
    const m = JSON.parse(fs.readFileSync(path.join(DIR, "agent-turn.workflow.json"), "utf8")) as Map;
    const edges = m.edges ?? [];
    const degree = (id: string) => edges.filter((e) => e.from === id || e.to === id).length;
    for (const peca of ["jevRoteador", "jevObservacoesRoteador", "jevCartaoRoteador"]) {
      expect(degree(peca), `${peca} com menos de 2 arestas — é ilha pelo invariante 1`).toBeGreaterThanOrEqual(2);
    }
    const league = (ofValue: string, to: string) => edges.some((e) => e.from === ofValue && e.to === to);
    expect(league("routerconfig", "jevRoteador"), "as intenções do roteador não chegam ao Jev").toBe(true);
    expect(league("jevObservacoesRoteador", "jevCartaoRoteador"), "a concordância do roteador não volta ao cartão").toBe(true);
    expect(league("jevCartaoRoteador", "jevRoteador"), "o cartão não muda o estado da tarefa").toBe(true);
  });
});

describe("the shift map knows all shifts", () => {

  const NOT_ARE_SHIFT: Record<string, string> = {
    watchdog: "vigia sessões e não roda modelo — não é turno de agente",
    flywheel: "ciclo de auto-aprimoramento, tem mapa próprio (flywheel)",
  };

  it("each turn type appears as a tile or tag on the turn map", () => {
    const queue = fs.readFileSync(
      path.join(process.cwd(), "lib/agent-engine/queue/queue.ts"),
      "utf8",
    );
    const m = /export type JobKind =([^;]+);/.exec(queue);

    expect(m, "não achei o union JobKind — ENSINE ESTE TESTE").toBeTruthy();
    const kinds = [...(m?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
    expect(kinds.length).toBeGreaterThan(3);

    const map = JSON.parse(
      fs.readFileSync(
        path.join(process.cwd(), "docs/architecture/agent-turn.workflow.json"),
        "utf8",
      ),
    ) as { nodes: Array<{ id: string; tag?: string; sublabel?: string; label?: string }> };

    const inHowText = map.nodes
      .map((n) => `${n.id} ${n.tag ?? ""} ${n.label ?? ""} ${n.sublabel ?? ""}`)
      .join(" | ");

    const absent = kinds
      .filter((k) => NOT_ARE_SHIFT[k] === undefined)
      .filter((k) => !inHowText.includes(k));

    expect(
      absent,
      "kind de turno que o mapa do turno não conhece. Peça nova do runtime entra no " +
        "mapa com pelo menos duas arestas (doutrina do sistema vivo) — ou entra em " +
        "NAO_SAO_TURNO com o motivo escrito.\n",
    ).toEqual([]);
  });

  it("every allowlist exception says why", () => {
    for (const [kind, why] of Object.entries(NOT_ARE_SHIFT)) {
      expect(why.length, `${kind} sem motivo escrito`).toBeGreaterThan(25);
    }
  });
});

describe("ceiling map knows all gate callers", () => {
  const RAIZES = ["lib", "workers", "app"];
  const DEFINITION = path.join("lib", "agent-engine", "edge", "llm", "run-model-call.ts");

  const scan = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "node_modules" ? [] : scan(p);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
    });

  it("each file that calls applyOrcamento has a node linked to the gate", () => {
    const callers = RAIZES.flatMap((r) => scan(path.join(process.cwd(), r)))
      .map((p) => path.relative(process.cwd(), p))
      .filter((p) => p !== DEFINITION)
      .filter((p) => /\bapplyBudget\(/.test(fs.readFileSync(p, "utf8")));

    expect(callers, "não achei chamador nenhum — ENSINE ESTE TESTE").toContain(
      path.join("workers", "media-derive-worker.ts"),
    );

    const map = JSON.parse(
      fs.readFileSync(path.join(DIR, "teto-de-orcamento.architecture.json"), "utf8"),
    ) as { nodes: Array<{ id: string; label?: string }>; edges: Array<{ from: string; to: string }> };
    const gate = map.nodes.find((n) => (n.label ?? "").includes("applyBudget"));
    expect(gate, "o nó do gate sumiu do mapa do teto").toBeTruthy();

    const absent = callers.filter((file) => {
      const name = path.basename(file).replace(/\.tsx?$/, "");
      const inValue = map.nodes.filter((n) => (n.label ?? "").includes(name)).map((n) => n.id);
      return !map.edges.some((e) => inValue.includes(e.from) && e.to === gate!.id);
    });
    expect(
      absent,
      "arquivo que chama aplicarOrcamento sem nó (com o nome do arquivo no label) " +
        "e aresta até o gate no mapa do teto.\n",
    ).toEqual([]);
  });
});
