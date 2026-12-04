import { afterEach, describe, expect, it } from "vitest";

import { NOTIFY_UI_CATEGORIES, getPrefsSnapshotDoServidor, prefsPadrao } from "@/lib/notifications/prefs";

const windowReal = globalThis.window;

afterEach(() => {
  globalThis.window = windowReal;
});


function patternWithoutWindow() {
  // @ts-expect-error — delete on purpose, so `typeof window === "undefined"` is true.
  delete globalThis.window;
  try {
    return prefsPadrao();
  } finally {
    globalThis.window = windowReal;
  }
}

describe("the server snapshot is identical to the pattern the server produces", () => {
  it("CONTROL: without this case, those at the bottom would pass with an empty list", () => {
    expect(NOTIFY_UI_CATEGORIES.length).toBeGreaterThanOrEqual(5);
  });

  it("the two objects are equal in depth", () => {
    expect(
      getPrefsSnapshotDoServidor(),
      "`PREFS_DO_SERVIDOR` divergiu de `prefsPadrao()`. Quem mudar um tem de " +
        "mudar o outro — senão o servidor e a primeira renderização do cliente " +
        "voltam a discordar, que é o defeito da issue #690.",
    ).toEqual(patternWithoutWindow());
  });

  it("every declared category exists in the server snapshot, in both channels", () => {
    const doServer = getPrefsSnapshotDoServidor();
    for (const category of NOTIFY_UI_CATEGORIES) {
      expect(doServer[category], `categoria \`${category}\` ausente`).toBeDefined();
      expect(typeof doServer[category].in_app).toBe("boolean");
      expect(typeof doServer[category].push).toBe("boolean");
    }
  });
});
