import { describe, expect, it } from "vitest";

import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";

import { FOLLOWUP_TEMPLATES, templateById, nicheTemplates } from "./index";
import { templateHorizonMs, templateTouches } from "./tipos";
import { buildLadder, waitLabel } from "./escada";

const STAGE = "44444444-4444-4444-8444-444444444444";
const DAY_MS = 86_400_000;

describe("follow-up template catalog", () => {
  it("includes four clinic journeys with unique ids and names", () => {
    const clinic = nicheTemplates("clinica");
    expect(clinic.map((m) => m.jornada)).toEqual(["Consultation", "Exam", "Surgery", "Missing"]);
    expect(new Set(FOLLOWUP_TEMPLATES.map((m) => m.id)).size).toBe(FOLLOWUP_TEMPLATES.length);


    expect(new Set(FOLLOWUP_TEMPLATES.map((m) => m.nome)).size).toBe(FOLLOWUP_TEMPLATES.length);
  });

  it("finds templates by id without inventing missing ones", () => {
    expect(templateById("clinica-exame-marcar")?.jornada).toBe("Exam");
    expect(templateById("nao-existe")).toBeUndefined();
  });

  describe.each(FOLLOWUP_TEMPLATES.map((m) => [m.id, m] as const))("%s", (_id, model) => {
    it("graphs pass shared database/builder schema", () => {
      const parsed = flowGraphSchema.safeParse(model.grafo);
      expect(parsed.success ? null : parsed.error.issues).toBeNull();
    });

    it("graphs are PUBLISHABLE with connected outputs and terminating nodes", () => {
      const r = validateFlowForPublish(model.grafo);
      expect(r.ok ? [] : r.errors).toEqual([]);
    });

    it("generated trigger_config is valid and cancels on reply", () => {
      const cfg = model.gatilho({ stageId: STAGE });
      const parsed = triggerConfigSchema.safeParse(cfg);
      expect(parsed.success ? null : parsed.error.issues).toBeNull();

      expect(parsed.success && parsed.data.cancel_on_reply).toBe(true);
    });

    it("pedeEtapa exactly matches stage-trigger templates for UI/publish consistency", () => {
      const cfg = model.gatilho({ stageId: STAGE });
      expect(cfg.kind === "stage_change").toBe(model.pedeEtapa);
    });

    it("trigger kinds have live engines rather than dead published flows", () => {
      // Mesma lista que `app/api/v1/ai/followup-flows/[id]/publish/route.ts`
      // aplica como allowlist. Um modelo fora dela instala e nunca dispara.
      expect(["manual", "webhook", "silence", "stage_change", "case_opened", "appointment_no_show", "lead_created"]).toContain(
        model.gatilho({ stageId: STAGE }).kind,
      );
    });

    it("no text interpolates profile fields, preventing health-data leakage", () => {
      for (const inValue of model.grafo.nodes) {
        if (inValue.type !== "action") continue;
        expect(inValue.config.mode).toBe("text");
        const bodyLocal = inValue.config.mode === "text" ? inValue.config.body : "";
        expect(bodyLocal).not.toMatch(/\{\{/);
        expect(bodyLocal.trim().length).toBeGreaterThan(20);
      }
    });

    it("acyclic graphs guarantee horizon calculation terminates", () => {
      const outputs = new Map<string, string[]>();
      for (const e of model.grafo.edges) {
        outputs.set(e.source, [...(outputs.get(e.source) ?? []), e.target]);
      }
      const visiting = new Set<string>();
      const ready = new Set<string>();
      const hasCycle = (id: string): boolean => {
        if (visiting.has(id)) return true;
        if (ready.has(id)) return false;
        visiting.add(id);
        const found = (outputs.get(id) ?? []).some(hasCycle);
        visiting.delete(id);
        ready.add(id);
        return found;
      };
      expect(model.grafo.nodes.some((n) => hasCycle(n.id))).toBe(false);
    });

    it("derives touches and horizon from graph", () => {
      expect(templateTouches(model.grafo)).toBeGreaterThanOrEqual(3);
      expect(templateHorizonMs(model.grafo)).toBeGreaterThan(0);
    });
  });


  it("surgery spans weeks; missed appointments span days", () => {
    const surgery = templateById("clinica-cirurgia-decisao")!;
    const missing = templateById("clinica-falta-remarcar")!;
    expect(templateHorizonMs(surgery.grafo)).toBeGreaterThan(60 * DAY_MS);
    expect(templateHorizonMs(missing.grafo)).toBeLessThan(15 * DAY_MS);
  });
});

describe("touch ladder", () => {
  it("connects all three reply-node outputs required by publishing", () => {
    const graph = buildLadder({
      prazoDeRespostaMs: 2 * DAY_MS,
      sim: { rotulo: "Topou", padrao: "quero" },
      notaDeResposta: "nota",
      toques: [
        { rotulo: "um", texto: "primeiro toque do fluxo, com texto de verdade" },
        { esperaAntesMs: DAY_MS, rotulo: "dois", texto: "segundo toque do fluxo, com texto de verdade" },
      ],
    });
    const outputsFromFirst = graph.edges.filter((e) => e.source === "resposta-1");
    expect(outputsFromFirst.map((e) => e.condition).sort((a, b) => a.type.localeCompare(b.type))).toEqual([
      { type: "always" },
      { type: "branch", branch_id: "topou" },
      { type: "branch", branch_id: "no_reply" },
    ]);


    expect(outputsFromFirst.find((e) => e.condition.type === "branch" && e.condition.branch_id === "no_reply")?.target)
      .toBe("espera-2");
    expect(validateFlowForPublish(graph).ok).toBe(true);
  });

  it("describes waits in days/hours, never milliseconds", () => {
    expect(waitLabel(DAY_MS)).toBe("Espera 1 dia");
    expect(waitLabel(21 * DAY_MS)).toBe("Espera 21 dias");
    expect(waitLabel(2 * 3_600_000)).toBe("Espera 2 horas");
  });
});
