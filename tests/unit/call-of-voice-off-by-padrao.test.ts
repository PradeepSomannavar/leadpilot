import { describe, expect, it, vi } from "vitest";

import { unpairVoice } from "@/lib/voice/desparear";
import type { WacallsClient } from "@/lib/wacalls/client";
import {
  isVoiceCallingEnabled,
  voiceState,
  doesInstallationOfferVoice,
} from "@/lib/voice/opt-in";

describe("VoicecallOn — capacity AND consent, never one or the other", () => {
  it("without the organization's choice, it remains OFF even when the service is standing", () => {
    expect(isVoiceCallingEnabled(null, true)).toBe(false);
  });

  it("the organization does not care what the facility does not offer", () => {


    expect(isVoiceCallingEnabled(true, false)).toBe(false);
  });

  it("connected requires BOTH ends", () => {
    expect(isVoiceCallingEnabled(true, true)).toBe(true);
  });

  it("Explicitly turning off is not to be confused with never having chosen", () => {
    expect(voiceState(false, true).motivo).toBe("organizacao_nao_ligou");
    expect(voiceState(null, true).motivo).toBe("organizacao_nao_ligou");
    expect(voiceState(true, false).motivo).toBe("instalacao_nao_oferece");
    expect(voiceState(true, true).motivo).toBe("ligada");
  });

  it("installation without service wins reason reading", () => {
    expect(voiceState(null, false).motivo).toBe("instalacao_nao_oferece");
  });

  it("`.env` without the key, empty or with just a space does not offer the feature", () => {
    expect(doesInstallationOfferVoice(undefined)).toBe(false);
    expect(doesInstallationOfferVoice("")).toBe(false);
    expect(doesInstallationOfferVoice("   ")).toBe(false);
    expect(doesInstallationOfferVoice("http://wacalls:8080")).toBe(true);
  });
});


function supabaseFalse(row: { id: string; wacalls_session_id: string | null } | null) {
  const writes: Array<Record<string, unknown>> = [];
  const chain = {
    select: () => chain,
    eq: () => chain,
    is: () => chain,
    maybeSingle: async () => ({ data: row, error: null }),
    update: (patch: Record<string, unknown>) => {
      writes.push(patch);
      return { eq: () => ({ eq: async () => ({ error: null }) }) };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { db: { from: () => chain } as any, escritas: writes };
}


function wacallsFalse(failureIn?: "logout" | "delete", error = "wacalls_502: caiu") {
  const steps: string[] = [];
  const customer = {
    logoutSession: async () => {
      steps.push("logout");
      if (failureIn === "logout") throw new Error(error);
    },
    deleteSession: async () => {
      steps.push("delete");
      if (failureIn === "delete") throw new Error(error);
    },
  } as unknown as WacallsClient;
  return { passos: steps, cliente: customer };
}

describe("despareaVoz — turning off is not hiding", () => {
  it("calls logout BEFORE delete, and only then archives the line", async () => {
    const { db, escritas: writes } = supabaseFalse({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente: customer, passos: steps } = wacallsFalse();

    const r = await unpairVoice(db, customer, "org-1");



    expect(steps, "o logout não foi chamado").toContain("logout");
    expect(steps, "o delete não foi chamado").toContain("delete");
    expect(steps.indexOf("logout")).toBeLessThan(steps.indexOf("delete"));

    expect(r.desapareado).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ status: "STOPPED", wacalls_session_id: null });
    expect(writes[0]!.archived_at).toBeTruthy();
  });

  it("if the service fails, the line is NOT archived", async () => {
    const { db, escritas: writes } = supabaseFalse({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente: customer } = wacallsFalse("logout");

    await expect(unpairVoice(db, customer, "org-1")).rejects.toThrow();
    expect(writes, "arquivou a linha mesmo com o aparelho vinculado").toEqual([]);
  });

  it("failure in DELETE also holds the bank", async () => {


    const { db, escritas: writes } = supabaseFalse({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente: customer } = wacallsFalse("delete");

    await expect(unpairVoice(db, customer, "org-1")).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it("session that the voice service no longer knows (404) unpairs and archives — does not tie up the organization", async () => {
    const { db, escritas: writes } = supabaseFalse({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente: customer, passos: steps } = wacallsFalse("logout", 'wacalls_404: {"error":"no session wa-1"}');

    const r = await unpairVoice(db, customer, "org-1");

    expect(r.desapareado).toBe(true);
    expect(steps).toEqual(["logout", "delete"]);
    expect(writes[0]).toMatchObject({ status: "STOPPED", wacalls_session_id: null });
  });

  it("control: only 404 is tolerated — 409, 401 or 500 continue to hold the bank", async () => {
    for (const error of ["wacalls_409: conflito", "wacalls_401: credencial", "wacalls_500: boom"]) {
      const { db, escritas: writes } = supabaseFalse({ id: "cs-1", wacalls_session_id: "wa-1" });
      const { cliente: customer } = wacallsFalse("delete", error);
      await expect(unpairVoice(db, customer, "org-1"), error).rejects.toThrow();
      expect(writes, error).toEqual([]);
    }
  });

  it("unpairing what has never been paired is success, not error", async () => {
    const { db, escritas: writes } = supabaseFalse(null);
    const { cliente: customer, passos: steps } = wacallsFalse();

    const r = await unpairVoice(db, customer, "org-1");

    expect(r).toEqual({ desapareado: false, channelSessionId: null });
    expect(steps, "falou com o serviço sem ter o que desparear").toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe("WaCalls client talks to authenticated upstream", () => {
  it("send Authorization: Bearer on every call", async () => {


    const fetchFalse = vi.fn(
      async (url: string, initLocal?: RequestInit) => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchFalse);

    const { WacallsClient } = await import("@/lib/wacalls/client");
    await new WacallsClient("http://wacalls:8080", "tok-123").listSessions().catch(() => {});

    expect(fetchFalse).toHaveBeenCalled();
    const init = fetchFalse.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-123");
    vi.unstubAllGlobals();
  });

  it("reads history from envelope `calls`, not `rows` of build without authentication", async () => {
    const fetchFalse = vi.fn(
      async (url: string, initLocal?: RequestInit) =>
        new Response(JSON.stringify({ calls: [{ callId: "c1" }], nextCursor: "abc" }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchFalse);

    const { WacallsClient } = await import("@/lib/wacalls/client");
    const out = await new WacallsClient("http://wacalls:8080", "tok").history("s1");

    expect(out.calls).toHaveLength(1);
    expect(out.nextCursor).toBe("abc");
    vi.unstubAllGlobals();
  });
});
