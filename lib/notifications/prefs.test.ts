import { afterEach, describe, expect, it } from "vitest";

import { NOTIFY_UI_CATEGORIES, algumPushLigado, canalLigado, gravarCanal, lerPrefs, tiposCalados } from "./prefs";

describe("prefs of notificaçãthe", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("liga and desliga channel by categoria", () => {
    expect(canalLigado("lead_assigned", "in_app")).toBe(true);
    gravarCanal("lead_assigned", "in_app", false);
    expect(lerPrefs().lead_assigned.in_app).toBe(false);
    expect(canalLigado("lead_won", "push")).toBe(true);
  });

  it("the interruptor legado espelha 'algum push enabled', nãthe the of message", () => {
    gravarCanal("message", "push", false);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("1");
    for (const cat of NOTIFY_UI_CATEGORIES) gravarCanal(cat, "push", false);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("0");
    gravarCanal("lead_assigned", "push", true);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("1");
  });

  const OLD = {
    message: { in_app: true, push: false },
    lead_assigned: { in_app: true, push: true },
    lead_won: { in_app: true, push: true },
    lead_lost: { in_app: true, push: true },
    mention: { in_app: true, push: true },
    call_inbound: { in_app: true, push: true },
  };

  it("aparelho disabled before of the atualizaçãthe continues without none Push", () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(OLD));
    window.localStorage.setItem("alerts.enabled", "0");
    for (const cat of NOTIFY_UI_CATEGORIES) expect(canalLigado(cat, "push"), cat).toBe(false);
    expect(algumPushLigado(lerPrefs())).toBe(false);

    expect(canalLigado("lead_assigned", "in_app")).toBe(true);
  });

  it("controle: the same storage with the aparelho enabled mantém the outros tipos", () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(OLD));
    window.localStorage.setItem("alerts.enabled", "1");
    expect(canalLigado("message", "push")).toBe(false);
    expect(canalLigado("lead_assigned", "push")).toBe(true);
  });

  it("religar the tipo after disso liga só ele", () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(OLD));
    window.localStorage.setItem("alerts.enabled", "0");
    gravarCanal("lead_assigned", "push", true);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("1");
    expect(tiposCalados(lerPrefs())).toEqual(NOTIFY_UI_CATEGORIES.filter((c) => c !== "lead_assigned"));
  });

  it("the tipos calados sãthe the of push disabled, and none enabled encerra the aparelho", () => {
    gravarCanal("message", "push", false);
    gravarCanal("handoff", "push", false);
    expect(tiposCalados(lerPrefs())).toEqual(["message", "handoff"]);
    expect(algumPushLigado(lerPrefs())).toBe(true);
    for (const cat of NOTIFY_UI_CATEGORIES) gravarCanal(cat, "push", false);
    expect(algumPushLigado(lerPrefs())).toBe(false);
  });
});
