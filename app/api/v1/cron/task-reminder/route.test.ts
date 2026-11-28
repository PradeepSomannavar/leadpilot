import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { preferenciaPadraoDeLembrete } from "@/lib/tarefas/preferencia-de-lembrete";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import {
  avisoDaCentral,
  chaveDoAviso,
  janelaDaVarredura,
  lembretesDaRodada,
  ocasiaoDaTarefa,
  type TarefaLida,
} from "./route";

const NOW = new Date("2026-10-13T12:00:00.000Z");
const MIN = 60_000;

function pref(override: Partial<ReturnType<typeof preferenciaPadraoDeLembrete>> = {}) {
  return { ...preferenciaPadraoDeLembrete(), ...override };
}

function task(override: Partial<TarefaLida> = {}): TarefaLida {
  return {
    id: "t1",
    organization_id: "org-1",
    assigned_to: "pessoa-1",
    due_date: new Date(NOW.getTime() + 30 * MIN).toISOString(),
    status: "pending",
    title: "Ligar para o cliente",
    ...override,
  };
}

const NO_PREFERENCE = new Map();
const NOTHING_SEEN = new Set<string>();
/** Who is still on the team, in the `${organization_id}:${user_id}` pair the route builds. */
const TEAM = new Set(["org-1:pessoa-1"]);

describe("lembretesDaRodada — the notification window", () => {
  it("a task due in 2h, with the default 1h window: the run does not notify", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 120 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("a task due in 30min: the run notifies, as task_due", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 30 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_due");
  });

  it("the window the PERSON chose is the one that counts", () => {
    const t = task({ due_date: new Date(NOW.getTime() + 30 * MIN).toISOString() });
    const preferences = new Map([["pessoa-1", pref({ antecedencia_min: 15 })]]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: preferences, jaAvisados: NOTHING_SEEN }, NOW)).toEqual([]);

    const withDay = new Map([["pessoa-1", pref({ antecedencia_min: 1440 })]]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: withDay, jaAvisados: NOTHING_SEEN }, NOW)[0]?.categoria).toBe(
      "task_due",
    );
  });
});

describe("lembretesDaRodada — the overdue one with no completion", () => {
  it("an overdue and pending task, with task_overdue on: fires", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_overdue");
  });

  it("an overdue BUT completed task generates no notice at all", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString(), status: "done" })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("the product default does NOT repeat on overdue — whoever did not choose receives only the lead-time notice", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });
});

describe("lembretesDaRodada — a switched-off preference sends nothing", () => {
  it("task_due off: the task inside the window stays without a notice", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_due: false })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("task_overdue off: the overdue task stays without a notice", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: false })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("both off: no task in the run becomes a notice", () => {
    const preferences = new Map([["pessoa-1", pref({ task_due: false, task_overdue: false })]]);
    const tasks = [
      task({ id: "t1", due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() }),
      task({ id: "t2", due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() }),
    ];
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: tasks, preferencias: preferences, jaAvisados: NOTHING_SEEN }, NOW)).toEqual([]);
  });
});

describe("lembretesDaRodada — what never becomes a notice", () => {
  it("a task with no assignee does not notify: there is nobody to send to", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ assigned_to: null })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("an already-notified occasion does not repeat — that is the lock the Central item stores", () => {
    const t = task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() });
    const jaAvisados = new Set([chaveDoAviso(ocasiaoDaTarefa(t, "task_due"))]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: NO_PREFERENCE, jaAvisados }, NOW)).toEqual([]);
  });

  it("the lock is PER CATEGORY: an already-notified task_due does not block the task_overdue", () => {
    // The same task has two moments, and the second doesn't vanish because the first
    // became a Central item — the person still needs to know the deadline passed.
    const t = task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() });
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [t],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: new Set([chaveDoAviso(ocasiaoDaTarefa(t, "task_due"))]),
      },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_overdue");
  });

  it("an assignee with no stored preference falls back to the product DEFAULT, not to silence", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toHaveLength(1);
  });
});

describe("the route writes into the TASK'S ORGANIZATION, and with the pair the lock reads", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("the Central item is born with organization_id coming from the task row", () => {
    expect(source).toContain("organization_id: task.organization_id");
    expect(source).not.toContain('searchParams.get("organization_id")');
  });

  it("the notice carries `ref_kind: task` and the task id — that is the pair the lock reads", () => {
    expect(source).toContain('ref_kind: "task"');
    expect(source).toContain("ref_id: task.id");
  });

  it("the lock reads the SAME occasion the write stores (category + task + assignee + deadline)", () => {
    expect(source).toContain("chaveDoAviso(");
    expect(source.match(/chaveDoAviso\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source).toContain("para_user_id, task_reminder_due_at");
    expect(source).toContain("task_reminder_due_at: prazoDaOcasiao(task.due_date)");
  });

  it("the push goes to the ASSIGNEE, not to the organization", () => {
    expect(source).toContain("enviarPushAoUsuario(task.organization_id, assignee");
  });

  it("tapping the push opens the assignee's tasks", () => {
    expect(source).toContain("href: HREF_MINHAS_TAREFAS");
  });

  it("audit only when there was an effect", () => {
    expect(source).toMatch(/if \(resultado\.avisadas > 0\) \{\s*void audit\(/);
  });
});

describe("the WhatsApp door is decided BEFORE any query", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("without opt-in the run does not even look up the organization's channel", () => {
    const optIn = source.indexOf("if (pref.whatsapp)");
    const channel = source.indexOf("sessaoProntaParaEnvio(");
    expect(optIn).toBeGreaterThan(-1);
    expect(channel).toBeGreaterThan(-1);
    expect(optIn).toBeLessThan(channel);
  });

  it("the person's number is looked up in the form the contact is stored in", () => {
    // The screen stores digits only; `contacts.phone_number` only accepts E.164 with `+`.
    // Comparing the raw number left the WhatsApp opt-in always at `sem_contato`.
    const lookupSource = source.slice(source.indexOf('.from("contacts")'));
    expect(lookupSource.slice(0, 400)).toContain('.in("phone_number", variants)');
    expect(source).toContain("phoneLookupVariants(phone)");
  });

  it("the digits-only number, as the screen stores it, becomes a variant the contact CHECK accepts", () => {
    // `contacts_phone_e164_format` is `^\+\d{8,15}$`: without a variant in that shape
    // the search never matches, whatever the query text is.
    const e164 = /^\+\d{8,15}$/;
    expect(e164.test("5511999990000")).toBe(false);
    expect(phoneLookupVariants("5511999990000").some((v) => e164.test(v))).toBe(true);
  });

  it("the contact is looked up INSIDE the task's organization", () => {
    const lookupSource = source.slice(source.indexOf('.from("contacts")'));
    expect(lookupSource.slice(0, 400)).toContain('.eq("organization_id", task.organization_id)');
  });

  it("the decision goes through `decidirWhatsappDoLembrete` — the rule lives in the pure module", () => {
    expect(source).toContain("decidirWhatsappDoLembrete(");
  });

  it("the WhatsApp skip is recorded, never silent", () => {
    expect(source).toContain("skip(`whatsapp_${decision.motivo}`)");
  });
});

describe("lembretesDaRodada — only whoever is still on the team receives", () => {
  const dueSoon = () => task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() });

  it("an assignee who left the organization does not become a notice", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: new Set<string>(), tarefas: [dueSoon()], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("an active membership in ANOTHER organization does not count", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: new Set(["org-2:pessoa-1"]), tarefas: [dueSoon()], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });
});

describe("the sweep that feeds the ruler", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("there is a FLOOR on the deadline: a long-overdue task does not fill the run's ceiling", () => {
    expect(source).toMatch(/\.gte\("due_date", floor\)/);
    expect(source).toMatch(/\.lte\("due_date", cutoff\)/);
  });

  it("the window goes from 1 day back to the largest lead time: the direction of the floor and the cutoff", () => {
    const { piso: floor, corte: cutoff } = janelaDaVarredura(NOW);
    const p = Date.parse(floor);
    const c = Date.parse(cutoff);
    expect(p).toBeLessThan(NOW.getTime());
    expect(c).toBeGreaterThan(NOW.getTime());
    const within = (ms: number) => ms >= p && ms <= c;
    expect(within(NOW.getTime() + 30 * MIN)).toBe(true); // due in 30 min
    expect(within(NOW.getTime() - 10 * MIN)).toBe(true); // was due 10 min ago
    expect(within(NOW.getTime() - 2 * 1440 * MIN)).toBe(false); // overdue by 2 days
  });

  it("reads each assignee's ACTIVE membership", () => {
    const lookupSource = source.slice(source.indexOf('.from("user_organizations")'));
    expect(source).toContain('.from("user_organizations")');
    expect(lookupSource.slice(0, 300)).toContain('.is("revoked_at", null)');
  });
});

describe("avisoDaCentral — the deadline notice belongs to the ASSIGNEE (doc 162, migration 0689)", () => {
  it("carries the assignee in para_user_id: the colleague does not see it, and their Mark all does not clear it", () => {
    const row = avisoDaCentral({ tarefa: task({ assigned_to: "pessoa-7" }), categoria: "task_due" });
    expect(row.para_user_id).toBe("pessoa-7");
    expect(row.organization_id).toBe("org-1");
    expect(row).toMatchObject({ kind: "task_due", ref_kind: "task", ref_id: "t1" });
  });

  it("the item's title is the task NAME — the push sentence does not go to Central", () => {
    for (const category of ["task_due", "task_overdue"] as const) {
      const row = avisoDaCentral({ tarefa: task({ title: "  Ligar para a Ana  " }), categoria: category });
      expect(row.title).toBe("Ligar para a Ana");
      expect(row).not.toHaveProperty("body");
    }
  });

  it("the run writes through the function, not a hand-made insert that would lose the owner", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8");
    expect(source).toMatch(/\.from\("agent_inbox_items"\)\s*\.insert\(avisoDaCentral\(/);
  });
});

describe("the phone reminder asks for the channel that reaches the device (#3358)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("the door that chooses the session receives the phone preference", () => {
    expect(source).toContain(
      "sessaoProntaParaEnvio(admin, task.organization_id, { preferirTelefone: true })",
    );
  });

  it("the chosen session is the SAME one that goes to `ensureConversation`", () => {
    // The preference only counts if it reaches sending: it's this `channelId` that opens the
    // conversation and the path the text goes out through.
    expect(source).toContain("ensureConversation(admin, task.organization_id, contactId, channelId)");
  });
});
