import { afterEach, describe, expect, it } from "vitest";

import { NOTIFY_UI_CATEGORIES, isAnyPushEnabled, isChannelEnabled, saveChannel, readPrefs, mutedTypes } from "./prefs";

describe("prefs of notificaçãthe", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("liga and desliga channel by categoria", () => {
    expect(isChannelEnabled("lead_assigned", "in_app")).toBe(true);
    saveChannel("lead_assigned", "in_app", false);
    expect(readPrefs().lead_assigned.in_app).toBe(false);
    expect(isChannelEnabled("lead_won", "push")).toBe(true);
  });

  it("the interruptor legado espelha 'algum push enabled', nãthe the of message", () => {
    saveChannel("message", "push", false);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("1");
    for (const cat of NOTIFY_UI_CATEGORIES) saveChannel(cat, "push", false);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("0");
    saveChannel("lead_assigned", "push", true);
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
    for (const cat of NOTIFY_UI_CATEGORIES) expect(isChannelEnabled(cat, "push"), cat).toBe(false);
    expect(isAnyPushEnabled(readPrefs())).toBe(false);

    expect(isChannelEnabled("lead_assigned", "in_app")).toBe(true);
  });

  it("controle: the same storage with the aparelho enabled mantém the outros tipos", () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(OLD));
    window.localStorage.setItem("alerts.enabled", "1");
    expect(isChannelEnabled("message", "push")).toBe(false);
    expect(isChannelEnabled("lead_assigned", "push")).toBe(true);
  });

  it("religar the tipo after disso liga só ele", () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(OLD));
    window.localStorage.setItem("alerts.enabled", "0");
    saveChannel("lead_assigned", "push", true);
    expect(window.localStorage.getItem("alerts.enabled")).toBe("1");
    expect(mutedTypes(readPrefs())).toEqual(NOTIFY_UI_CATEGORIES.filter((c) => c !== "lead_assigned"));
  });

  it("the tipos calados sãthe the of push disabled, and none enabled encerra the aparelho", () => {
    saveChannel("message", "push", false);
    saveChannel("handoff", "push", false);
    expect(mutedTypes(readPrefs())).toEqual(["message", "handoff"]);
    expect(isAnyPushEnabled(readPrefs())).toBe(true);
    for (const cat of NOTIFY_UI_CATEGORIES) saveChannel(cat, "push", false);
    expect(isAnyPushEnabled(readPrefs())).toBe(false);
  });
});
