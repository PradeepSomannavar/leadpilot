import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DATABASE_CONTROLS,
  conversationControl,
  queueControls,
  CONTROL_LABEL,
  REASON_LABEL,
  type ControlFacts,
} from "./command-of-the-conversation";

const NOW = new Date("2026-08-24T12:00:00.000Z");
const ATTENDANT = "11111111-1111-4111-8111-111111111111";

function facts(over: Partial<ControlFacts> = {}): ControlFacts {
  return { status: "open", assigned_to_user_id: null, ...over };
}

describe("comandoDaConversa — who controls the conversation", () => {
  it("open conversation without owner or silence: automation controls it", () => {
    const r = conversationControl(facts(), NOW);
    expect(r.comando).toEqual({ quem: "automatico" });
    expect(r.automaticoAtivo).toBe(true);
    expect(r.motivo).toBeNull();
  });

  it("with owner: the person controls it, including the server-resolved name", () => {
    const r = conversationControl(
      facts({ assigned_to_user_id: ATTENDANT, assigned_to_user_name: "Maria Silva" }),
      NOW,
    );
    expect(r.comando).toEqual({ quem: "humano", userId: ATTENDANT, nome: "Maria Silva" });
  });

  it("owner without a resolved name: remains human with null name, never hides ownership", () => {


    const r = conversationControl(facts({ assigned_to_user_id: ATTENDANT }), NOW);
    expect(r.comando).toEqual({ quem: "humano", userId: ATTENDANT, nome: null });
  });

  it("ownerless and silenced: queued, automation left and nobody took over", () => {
    const r = conversationControl(facts({ status: "pending", bot_silenced_until: "infinity" }), NOW);
    expect(r.comando).toEqual({ quem: "aguardando" });
    expect(r.automaticoAtivo).toBe(false);
    expect(r.motivo).toBe("pausado");
  });
});

describe("comandoDaConversa — is automation active?", () => {
  it("'infinity' is DURABLE silence, not an invalid date", () => {


    expect(Number.isNaN(new Date("infinity").getTime())).toBe(true);
    const r = conversationControl(facts({ bot_silenced_until: "infinity" }), NOW);
    expect(r.automaticoAtivo).toBe(false);
  });

  it("past silence does not silence anything", () => {
    const r = conversationControl(
      facts({ bot_silenced_until: "2026-08-24T11:55:00.000Z" }),
      NOW,
    );
    expect(r.automaticoAtivo).toBe(true);
    expect(r.motivo).toBeNull();
  });

  it("finite future silence without owner: sliding window states WHEN automation returns", () => {
    const r = conversationControl(
      facts({ bot_silenced_until: "2026-08-24T12:04:00.000Z" }),
      NOW,
    );
    expect(r.motivo).toBe("resposta_humana_recente");
    expect(r.silencioAte?.toISOString()).toBe("2026-08-24T12:04:00.000Z");
  });

  it("only 'resposta_humana_recente' includes a clock; other reasons require action", () => {
    for (const f of [
      facts({ bot_silenced_until: "infinity" }),
      facts({ force_human: true }),
      facts({ assigned_to_user_id: ATTENDANT, bot_silenced_until: "infinity" }),
    ]) {
      expect(conversationControl(f, NOW).silencioAte).toBeNull();
    }
  });

  it("force_human overrides local silence: names the CONTACT reason", () => {
    const r = conversationControl(
      facts({ force_human: true, bot_silenced_until: "infinity" }),
      NOW,
    );
    expect(r.motivo).toBe("contato_travado");
  });

  it("owner and durable silence: someone took over", () => {
    const r = conversationControl(
      facts({ status: "claimed", assigned_to_user_id: ATTENDANT, bot_silenced_until: "infinity" }),
      NOW,
    );
    expect(r.motivo).toBe("atendente_no_comando");
  });

  it("durable silence without owner: generic pause, action returns control", () => {
    const r = conversationControl(facts({ bot_silenced_until: "infinity" }), NOW);
    expect(r.motivo).toBe("pausado");
    expect(r.travaVigente).toBe(true);
  });

  it("C-075: MOBILE reply pause has its own reason and a reversible lock", () => {
    const r = conversationControl(
      facts({
        status: "claimed",
        bot_silenced_until: "infinity",
        last_handoff_reason: "Manual support through the channel (reply outside the CRM)",
      }),
      NOW,
    );
    expect(r.motivo).toBe("atendimento_pelo_celular");
    expect(r.travaVigente).toBe(true);
    expect(REASON_LABEL.atendimento_pelo_celular).toMatch(/#on/i);
  });

  it("unreadable value fails CLOSED: treats as silenced, never claims active", () => {
    const r = conversationControl(facts({ bot_silenced_until: "isto-nao-e-data" }), NOW);
    expect(r.automaticoAtivo).toBe(false);
  });
});

describe("comandoDaConversa — closed conversation", () => {
  it.each(["closed", "archived"])("%s: command is 'encerrada' without a silence reason", (status) => {
    const r = conversationControl(facts({ status }), NOW);
    expect(r.comando).toEqual({ quem: "encerrada" });
    expect(r.automaticoAtivo).toBe(false);
    expect(r.motivo).toBeNull();
  });

  it("closed WITH owner preserves who served it — see what the screen must NOT claim", () => {
    const r = conversationControl(
      facts({ status: "closed", assigned_to_user_id: ATTENDANT, assigned_to_user_name: "Maria" }),
      NOW,
    );
    expect(r.comando.quem).toBe("humano");
    expect(r.automaticoAtivo).toBe(false);
  });
});

describe("what the screen must NOT claim", () => {
  it("organization without automation: ownerless conversation is 'ninguem', not 'automatico'", () => {
    const r = conversationControl(facts({ automaticoDaOrg: false }), NOW);
    expect(r.comando).toEqual({ quem: "ninguem" });
  });

  it("⭐ no agent on THIS number: queued ('aguardando'), neither 'ninguem' nor 'automatico' (#4012)", () => {
    const r = conversationControl(facts({ automaticoDaConversa: false }), NOW);
    expect(r.comando).toEqual({ quem: "aguardando" });
    expect(r.automaticoAtivo).toBe(false);

    expect(r.motivo).toBeNull();
  });

  it("organization AND number without agents: 'ninguem', matching the database wrapper order (#4012)", () => {
    const r = conversationControl(facts({ automaticoDaOrg: false, automaticoDaConversa: false }), NOW);
    expect(r.comando).toEqual({ quem: "ninguem" });
    expect(r.automaticoAtivo).toBe(false);
  });

  it("number without agent and active silence: remains queued with silence as the reason", () => {
    const r = conversationControl(facts({ automaticoDaConversa: false, bot_silenced_until: "infinity" }), NOW);
    expect(r.comando).toEqual({ quem: "aguardando" });
    expect(r.motivo).toBe("pausado");
  });

  it("agent on the number (true): remains 'automatico'", () => {
    const r = conversationControl(facts({ automaticoDaConversa: true }), NOW);
    expect(r.comando).toEqual({ quem: "automatico" });
    expect(r.automaticoAtivo).toBe(true);
  });

  it("number without agent but WITH human owner: the person controls it", () => {
    const r = conversationControl(facts({ automaticoDaConversa: false, assigned_to_user_id: ATTENDANT }), NOW);
    expect(r.comando).toEqual({ quem: "humano", userId: ATTENDANT, nome: null });
  });

  it("'unknown' does NOT mean 'absent': missing read preserves prior behavior", () => {
    for (const f of [facts(), facts({ automaticoDaOrg: undefined })]) {
      expect(conversationControl(f, NOW).comando).toEqual({ quem: "automatico" });
    }
  });

  it("organization without automation does not change control when a human owns it", () => {


    const r = conversationControl(
      facts({ assigned_to_user_id: ATTENDANT, assigned_to_user_name: "Maria", automaticoDaOrg: false }),
      NOW,
    );
    expect(r.comando).toEqual({ quem: "humano", userId: ATTENDANT, nome: "Maria" });
  });

  it("CLOSED conversation still names who served it", () => {


    const r = conversationControl(
      facts({ status: "closed", assigned_to_user_id: ATTENDANT, assigned_to_user_name: "Maria" }),
      NOW,
    );
    expect(r.comando).toEqual({ quem: "humano", userId: ATTENDANT, nome: "Maria" });

    expect(r.automaticoAtivo).toBe(false);
  });

  it("closed WITHOUT owner is 'encerrada': no name to preserve", () => {
    expect(conversationControl(facts({ status: "archived" }), NOW).comando).toEqual({
      quem: "encerrada",
    });
  });
});

describe("travaVigente — the fact deciding the return button", () => {
  it("clean closed conversation has no lock: return button must not appear", () => {
    const r = conversationControl(
      facts({ status: "closed", assigned_to_user_id: ATTENDANT }),
      NOW,
    );
    expect(r.automaticoAtivo).toBe(false);
    expect(r.travaVigente).toBe(false);
  });

  it("closed conversation WITH lingering lock MUST show the return button", () => {
    for (const f of [
      facts({ status: "closed", assigned_to_user_id: ATTENDANT, bot_silenced_until: "infinity" }),
      facts({ status: "archived", force_human: true }),
    ]) {
      expect(conversationControl(f, NOW).travaVigente).toBe(true);
    }
  });

  it("human owner WITHOUT lock (round-robin assignment) has nothing to return", () => {
    const r = conversationControl(
      facts({ status: "claimed", assigned_to_user_id: ATTENDANT }),
      NOW,
    );
    expect(r.automaticoAtivo).toBe(true);
    expect(r.travaVigente).toBe(false);
  });
});

describe("the mirror between screen and engine", () => {
  const ROOT = join(__dirname, "..", "..");

  it("modern engine gate still reads exactly force_human + bot_silenced_until", () => {
    const source = readFileSync(
      join(ROOT, "lib/agent-engine/agent/human-handoff.ts"),
      "utf8",
    );
    const body = source.slice(source.indexOf("export async function isLeadInHandoff"));
    const sql = body.slice(body.indexOf("`"), body.indexOf("[tenantId, leadId]"));
    const columns = ["force_human", "bot_silenced_until"];
    for (const c of columns) expect(sql).toContain(c);


    for (const notExpected of ["assignee_kind", "assigned_to_user_id", "last_handoff_at"]) {
      expect(sql).not.toContain(notExpected);
    }
  });

  it("legacy worker retains the three guards this function mirrors", () => {
    const source = readFileSync(join(ROOT, "workers/ai-response-worker.ts"), "utf8");
    expect(source).toContain('skip("force_human")');
    expect(source).toContain('skip("assigned_to_human")');
    expect(source).toContain('skip("silenced_post_handoff")');
  });

  it("every state and reason has a label, and the state word is 'automático'", () => {
    expect(Object.keys(CONTROL_LABEL).sort()).toEqual(
      ["aguardando", "automatico", "encerrada", "humano", "ninguem"],
    );
    expect(Object.keys(REASON_LABEL)).toHaveLength(6);


    for (const label of Object.values(REASON_LABEL)) {
      expect(label).not.toMatch(/\bIA\b/);
    }
  });
});

describe("additions when the database began computing the same command", () => {
  it("'-infinity' is NOT silence: its silence already expired", () => {


    const r = conversationControl(facts({ bot_silenced_until: "-infinity" }), NOW);
    expect(r.comando).toEqual({ quem: "automatico" });
    expect(r.automaticoAtivo).toBe(true);
  });

  it("a genuinely unreadable date STILL silences: fail closed", () => {
    expect(conversationControl(facts({ bot_silenced_until: "banana" }), NOW).automaticoAtivo).toBe(
      false,
    );
    expect(conversationControl(facts({ bot_silenced_until: "infinity" }), NOW).automaticoAtivo).toBe(
      false,
    );
  });

  it("'resolved' is closed and therefore does not enter the queue", () => {
    const r = conversationControl(facts({ status: "resolved" }), NOW);
    expect(r.comando).toEqual({ quem: "encerrada" });
    expect(r.motivo).toBeNull();
  });

  it("opted-out contact: automation does not serve it and the screen states the right reason", () => {
    const r = conversationControl(facts({ is_blocked: true }), NOW);
    expect(r.comando).toEqual({ quem: "aguardando" });
    expect(r.automaticoAtivo).toBe(false);
    expect(r.motivo).toBe("contato_descadastrado");
  });

  it("BUT opting out does NOT enable 'Devolver ao automático': that would be decorative", () => {
    // `travaVigente` é o que desenha o botão. Devolver não desfaz opt-out: o
    // `stopGate` de before-send recusa na mesma. É o defeito do PR #295.
    expect(conversationControl(facts({ is_blocked: true }), NOW).travaVigente).toBe(false);

    const withAsTwo = conversationControl(facts({ is_blocked: true, force_human: true }), NOW);
    expect(withAsTwo.travaVigente).toBe(false);
    expect(withAsTwo.motivo).toBe("contato_descadastrado");
  });

  it("control: force_human alone STILL enables the button", () => {


    const r = conversationControl(facts({ force_human: true }), NOW);
    expect(r.travaVigente).toBe(true);
    expect(r.motivo).toBe("contato_travado");
  });

  it("queue requests 'aguardando' AND 'ninguem', with 'automatico' only during deployment", () => {
    expect(queueControls(true)).toEqual(["aguardando", "ninguem"]);
    expect(queueControls(undefined)).toEqual(["aguardando", "ninguem"]);
    expect(queueControls(false)).toEqual(["aguardando", "ninguem", "automatico"]);
  });

  it("database vocabulary has FIVE values: SQL now returns 'ninguem' (#4012)", () => {
    expect([...DATABASE_CONTROLS]).toEqual([
      "humano",
      "automatico",
      "aguardando",
      "encerrada",
      "ninguem",
    ]);


    expect(CONTROL_LABEL.ninguem).toBe("No agent");
  });
});

describe("comandoDaConversa — WhatsApp group (I3)", () => {
  it("ownerless group belongs to the HUMAN queue ('aguardando'), never 'Automático atendendo'", () => {
    const r = conversationControl(facts({ is_group: true, automaticoDaOrg: true }), NOW);
    expect(r.comando.quem).toBe("aguardando");
    expect(r.automaticoAtivo).toBe(false);

    expect(r.travaVigente).toBe(false);
    expect(r.motivo).toBeNull();
  });
  it("owned group still names its attendant; closed group remains closed", () => {
    expect(conversationControl(facts({ is_group: true, assigned_to_user_id: ATTENDANT }), NOW).comando.quem).toBe("humano");
    expect(conversationControl(facts({ is_group: true, status: "closed" }), NOW).comando.quem).toBe("encerrada");
  });
  it("control: the same non-group conversation belongs to automation", () => {
    expect(conversationControl(facts({ is_group: false, automaticoDaOrg: true }), NOW).comando.quem).toBe("automatico");
  });
});
