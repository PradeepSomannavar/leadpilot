import { describe, expect, it } from "vitest";

import {
  ANTCEDENCIA_PADRAO_MIN,
  decidirLembreteDeTarefa,
  decidirWhatsappDoLembrete,
  lerPreferenciaDeLembrete,
  preferenciaPadraoDeLembrete,
} from "./preferencia-de-lembrete";

const NOW = new Date("2026-10-13T12:00:00.000Z");
const MIN = 60_000;

function pref(override: Partial<ReturnType<typeof preferenciaPadraoDeLembrete>> = {}) {
  return { ...preferenciaPadraoDeLembrete(), ...override };
}

function expiresIn(minutes: number): string {
  return new Date(NOW.getTime() + minutes * MIN).toISOString();
}

describe("Default reminder is 1h with repetition disabled", () => {
  it("task_due starts enabled with a one-hour window", () => {
    const p = preferenciaPadraoDeLembrete();
    expect(p.task_due).toBe(true);
    expect(p.antecedencia_min).toBe(ANTCEDENCIA_PADRAO_MIN);
    expect(ANTCEDENCIA_PADRAO_MIN).toBe(60);
  });

  it("task_overdue starts DISABLED because repetition is optional opt-in", () => {
    expect(preferenciaPadraoDeLembrete().task_overdue).toBe(false);
  });

  it("WhatsApp starts disabled without a number as an optional channel", () => {
    const p = preferenciaPadraoDeLembrete();
    expect(p.whatsapp).toBe(false);
    expect(p.whatsapp_numero).toBeNull();
  });
});

describe("Task reminder decision — notice window", () => {
  it("Due in 2h with a 1h window: no notice yet", () => {
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(120), status: "pending" }, NOW, pref())).toBeNull();
  });

  it("Due in 59min: task_due", () => {
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(59), status: "pending" }, NOW, pref())).toBe("task_due");
  });

  it("Exactly 60min with a 1h window: task_due as configured", () => {
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(60), status: "pending" }, NOW, pref())).toBe("task_due");
  });

  it("A 15min window does not warn 30min early", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(30), status: "pending" }, NOW, pref({ antecedencia_min: 15 })),
    ).toBeNull();
  });

  it("A 15min window warns with 10min remaining", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(10), status: "pending" }, NOW, pref({ antecedencia_min: 15 })),
    ).toBe("task_due");
  });

  it("A one-day window warns 12h early", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(12 * 60), status: "pending" }, NOW, pref({ antecedencia_min: 1440 })),
    ).toBe("task_due");
  });

  it("An invalid window falls back to 1h rather than losing reminders", () => {
    const p = { ...pref(), antecedencia_min: -5 } as unknown as ReturnType<typeof preferenciaPadraoDeLembrete>;
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(30), status: "pending" }, NOW, p)).toBe("task_due");
  });
});

describe("Task reminder decision — overdue without completion", () => {
  it("Overdue pending tasks produce task_overdue when enabled", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(-5), status: "pending" }, NOW, pref({ task_overdue: true })),
    ).toBe("task_overdue");
  });

  it("Overdue in_progress tasks also count as incomplete", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(-60), status: "in_progress" }, NOW, pref({ task_overdue: true })),
    ).toBe("task_overdue");
  });

  it("Overdue BUT completed tasks produce no notice", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(-5), status: "done" }, NOW, pref({ task_overdue: true })),
    ).toBeNull();
  });

  it("Overdue canceled tasks produce no notice", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(-5), status: "cancelled" }, NOW, pref({ task_overdue: true })),
    ).toBeNull();
  });

  it("Overdue tasks do not also receive task_due; notices do not stack", () => {
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(-5), status: "pending" }, NOW, pref())).toBeNull();
  });

  it("Due EXACTLY now means overdue, not advance notice", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: NOW.toISOString(), status: "pending" }, NOW, pref({ task_overdue: true })),
    ).toBe("task_overdue");
  });
});

describe("Task reminder decision — cases that never notify", () => {
  it("Tasks without deadlines produce no reminders", () => {
    expect(decidirLembreteDeTarefa({ due_date: null, status: "pending" }, NOW, pref())).toBeNull();
  });

  it("Unreadable dates neither remind nor throw", () => {
    expect(() => decidirLembreteDeTarefa({ due_date: "ontem", status: "pending" }, NOW, pref())).not.toThrow();
    expect(decidirLembreteDeTarefa({ due_date: "ontem", status: "pending" }, NOW, pref())).toBeNull();
  });
});

describe("Disabled preferences send nothing", () => {
  it("Disabled task_due suppresses notices within the window", () => {
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(10), status: "pending" }, NOW, pref({ task_due: false }))).toBeNull();
  });

  it("Disabled task_overdue suppresses overdue notices", () => {
    expect(
      decidirLembreteDeTarefa({ due_date: expiresIn(-10), status: "pending" }, NOW, pref({ task_overdue: false })),
    ).toBeNull();
  });

  it("Both disabled means no task notice regardless of proximity", () => {
    const p = pref({ task_due: false, task_overdue: false });
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(1), status: "pending" }, NOW, p)).toBeNull();
    expect(decidirLembreteDeTarefa({ due_date: expiresIn(-1), status: "pending" }, NOW, p)).toBeNull();
  });
});

describe("Read reminder preference — metadata is external data", () => {
  it("Without saved preferences, uses product defaults", () => {
    expect(lerPreferenciaDeLembrete(undefined)).toEqual(preferenciaPadraoDeLembrete());
    expect(lerPreferenciaDeLembrete(null)).toEqual(preferenciaPadraoDeLembrete());
    expect(lerPreferenciaDeLembrete({})).toEqual(preferenciaPadraoDeLembrete());
  });

  it("Returns the complete user selection", () => {
    expect(
      lerPreferenciaDeLembrete({
        lembretes_de_tarefa: { task_due: false, task_overdue: true, antecedencia_min: 15, whatsapp: true, whatsapp_numero: "5511999990000" },
      }),
    ).toEqual({ task_due: false, task_overdue: true, antecedencia_min: 15, whatsapp: true, whatsapp_numero: "5511999990000" });
  });

  it("Unsupported advance windows fall back to 1h", () => {
    for (const invalid of [0, -1, 17, 999999, "1 hour", null]) {
      const read = lerPreferenciaDeLembrete({ lembretes_de_tarefa: { antecedencia_min: invalid } });
      expect(read.antecedencia_min).toBe(ANTCEDENCIA_PADRAO_MIN);
    }
  });

  it("Accepts all three screen-provided advance windows", () => {
    for (const valid of [15, 60, 1440]) {
      expect(lerPreferenciaDeLembrete({ lembretes_de_tarefa: { antecedencia_min: valid } }).antecedencia_min).toBe(valid);
    }
  });

  it("Malformed booleans use their own default, not its inverse", () => {
    const readLocal = lerPreferenciaDeLembrete({ lembretes_de_tarefa: { task_due: "sim", task_overdue: 1 } });
    expect(readLocal.task_due).toBe(true);
    expect(readLocal.task_overdue).toBe(false);
  });

  it("Nonstring WhatsApp numbers are ignored", () => {
    expect(lerPreferenciaDeLembrete({ lembretes_de_tarefa: { whatsapp: true, whatsapp_numero: 55119 } }).whatsapp_numero).toBeNull();
  });
});

describe("WhatsApp reminder decision — optional channel", () => {
  const withChannel = { temCanal: true, temTelefone: true, temContato: true };

  it("Without opting into WhatsApp, sends nothing despite ready channel and number", () => {
    const r = decidirWhatsappDoLembrete({ ...withChannel, pref: pref({ whatsapp: false }) });
    expect(r.enviar).toBe(false);
    expect(r.motivo).toBe("whatsapp_desligado");
  });

  it("Opted in without an organization channel session does NOT ATTEMPT", () => {
    const r = decidirWhatsappDoLembrete({ ...withChannel, temCanal: false, pref: pref({ whatsapp: true }) });
    expect(r.enviar).toBe(false);
    expect(r.motivo).toBe("sem_canal");
  });

  it("Opted in with channel but no owner phone does not attempt", () => {
    const r = decidirWhatsappDoLembrete({ ...withChannel, temTelefone: false, pref: pref({ whatsapp: true }) });
    expect(r.enviar).toBe(false);
    expect(r.motivo).toBe("sem_telefone");
  });

  it("Opted in with channel and phone but no company contact does not attempt", () => {
    const r = decidirWhatsappDoLembrete({ ...withChannel, temContato: false, pref: pref({ whatsapp: true }) });
    expect(r.enviar).toBe(false);
    expect(r.motivo).toBe("sem_contato");
  });

  it("Opted in with channel, phone and contact sends", () => {
    const r = decidirWhatsappDoLembrete({ ...withChannel, pref: pref({ whatsapp: true, whatsapp_numero: "5511999990000" }) });
    expect(r.enviar).toBe(true);
    expect(r.motivo).toBeNull();
  });
});
