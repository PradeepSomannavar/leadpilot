import { describe, expect, it } from "vitest";

import { PROVIDERS_DE_MENSAGEM, PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";

import { escolherSessaoParaEnvio, sessaoProntaParaEnvio } from "./start-conversation";

const PROVIDERS_THAT_REACH_DEVICE: readonly string[] = PROVIDERS_DE_TELEFONE;


const DEVICE_PROVIDER = PROVIDERS_DE_TELEFONE[0] as string;


const PROVIDER_SOCIAL = PROVIDERS_DE_MENSAGEM.find(
  (p) => !PROVIDERS_THAT_REACH_DEVICE.includes(p),
) as string;

type Row = {
  id: string;
  organization_id: string;
  provider: string;
  status: string;
  archived_at: string | null;
  created_at: string;

  metadata?: Record<string, unknown> | null;
};


function databaseOfFake(rows: Row[]) {
  const build = () => {
    let current = [...rows];
    let limit: number | null = null;
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        current = current.filter((l) => (l as Record<string, unknown>)[column] === value);
        return chain;
      },
      is: (column: string, value: unknown) => {
        current = current.filter((l) => ((l as Record<string, unknown>)[column] ?? null) === value);
        return chain;
      },
      in: (column: string, values: readonly unknown[]) => {
        current = current.filter((l) => values.includes((l as Record<string, unknown>)[column]));
        return chain;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        const signal = options?.ascending === false ? -1 : 1;
        current = [...current].sort(
          (a, b) =>
            signal *
            String((a as Record<string, unknown>)[column] ?? "").localeCompare(
              String((b as Record<string, unknown>)[column] ?? ""),
            ),
        );
        return chain;
      },
      limit: (n: number) => {
        limit = n;
        return chain;
      },
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        ok({ data: limit === null ? current : current.slice(0, limit), error: null }),
    };
    return chain;
  };
  return { from: () => build() } as never;
}


const SOCIAL: Row = {
  id: "instagram",
  organization_id: "org-1",
  provider: PROVIDER_SOCIAL,
  status: "WORKING",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};


const FACEBOOK: Row = { ...SOCIAL, id: "facebook", created_at: "2026-02-01T00:00:00Z" };


const WHATSAPP: Row = {
  id: "whatsapp",
  organization_id: "org-1",
  provider: DEVICE_PROVIDER,
  status: "WORKING",
  archived_at: null,
  created_at: "2026-06-01T00:00:00Z",
};


function providerOf(sessionId: string | null, rows: Row[]): string | null {
  return rows.find((l) => l.id === sessionId)?.provider ?? null;
}

describe("PHONE destinations select a channel that reaches the device (#3358)", () => {
  it("`ensureConversation` receives the WhatsApp session even when the social session is older", async () => {
    const scenario = [SOCIAL, WHATSAPP];
    const sessionDeliveredOnEnsureConversation = await sessaoProntaParaEnvio(
      databaseOfFake(scenario),
      "org-1",
      { preferirTelefone: true },
    );

    expect(sessionDeliveredOnEnsureConversation).toBe("whatsapp");
    expect(PROVIDERS_THAT_REACH_DEVICE).toContain(
      providerOf(sessionDeliveredOnEnsureConversation, scenario),
    );
  });

  it("organization with ONLY social channels still selects the oldest WORKING session", async () => {
    const onlySocial = [SOCIAL, FACEBOOK];
    const sessionDeliveredOnEnsureConversation = await sessaoProntaParaEnvio(
      databaseOfFake(onlySocial),
      "org-1",
      { preferirTelefone: true },
    );

    expect(sessionDeliveredOnEnsureConversation).toBe("instagram");
    expect(PROVIDERS_THAT_REACH_DEVICE).not.toContain(
      providerOf(sessionDeliveredOnEnsureConversation, onlySocial),
    );
  });

  it("offline WhatsApp still beats WORKING social channels for phone destinations", async () => {
    const withWhatsappOutsideOfAr = [SOCIAL, { ...WHATSAPP, status: "STOPPED" }];
    const sessionDeliveredOnEnsureConversation = await sessaoProntaParaEnvio(
      databaseOfFake(withWhatsappOutsideOfAr),
      "org-1",
      { preferirTelefone: true },
    );

    expect(PROVIDERS_THAT_REACH_DEVICE).toContain(
      providerOf(sessionDeliveredOnEnsureConversation, withWhatsappOutsideOfAr),
    );
  });

  it("ARCHIVED WhatsApp is excluded as deleted", async () => {


    const withWhatsappArchived = [SOCIAL, { ...WHATSAPP, archived_at: "2026-07-01T00:00:00Z" }];
    const sessionDeliveredOnEnsureConversation = await sessaoProntaParaEnvio(
      databaseOfFake(withWhatsappArchived),
      "org-1",
      { preferirTelefone: true },
    );

    expect(sessionDeliveredOnEnsureConversation).toBe("instagram");
  });

  it("callers WITHOUT the preference still select by creation order", async () => {
    const scenarioLocal = [SOCIAL, WHATSAPP];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("instagram");
    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1", {})).toBe("instagram");
  });
});

describe("opening without a selected channel skips DISABLED channels (#4092)", () => {

  const OFF: Row = {
    ...WHATSAPP,
    id: "desligado",
    created_at: "2025-01-01T00:00:00Z",
    metadata: { disabled: true },
  };

  it("skips the oldest disabled channel and returns the next send-capable session", async () => {


    const scenarioLocal = [OFF, WHATSAPP];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("whatsapp");
  });

  it("ALL disabled: returns no session rather than selecting a dead channel", async () => {
    const scenarioLocal = [OFF, { ...SOCIAL, metadata: { disabled: true } }];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBeNull();
  });

  it("`disabled: false` does NOT disable: uses the product's strict `=== true` check", async () => {
    const explicit = { ...OFF, metadata: { disabled: false } };
    const scenarioLocal = [explicit, WHATSAPP];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("desligado");
  });

  it("offline channels still lose to WORKING channels even when older", async () => {


    const stopped = { ...WHATSAPP, id: "parado", status: "STOPPED", created_at: "2025-01-01T00:00:00Z" };
    const scenarioLocal = [stopped, WHATSAPP];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("whatsapp");
  });

  it("without WORKING channels, the final unarchived fallback remains unchanged", async () => {
    const stopped = { ...WHATSAPP, id: "parado", status: "STOPPED", created_at: "2025-06-01T00:00:00Z" };
    const scenarioLocal = [OFF, stopped];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("parado");
  });

  it("ties still choose the OLDEST send-capable channel, not the newest", async () => {
    const readyA = { ...WHATSAPP, id: "pronto-a", created_at: "2026-03-01T00:00:00Z" };
    const readyB = { ...WHATSAPP, id: "pronto-b", created_at: "2026-04-01T00:00:00Z" };
    const scenarioLocal = [OFF, readyA, readyB];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("pronto-a");
  });

  it("another organization's channel is excluded even when oldest and enabled", async () => {
    const ofOther = { ...WHATSAPP, id: "da-outra", organization_id: "org-2" };
    const scenarioLocal = [ofOther, WHATSAPP];

    expect(await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1")).toBe("whatsapp");
  });

  it("PHONE destination skips disabled channels while retaining preference over newer social channels", async () => {
    const socialNew = { ...SOCIAL, id: "social-nova", created_at: "2026-07-01T00:00:00Z" };
    const scenarioLocal = [OFF, socialNew, WHATSAPP];

    expect(
      await sessaoProntaParaEnvio(databaseOfFake(scenarioLocal), "org-1", { preferirTelefone: true }),
    ).toBe("whatsapp");
  });

  it("selection explains missing sessions: `todosDesligados` distinguishes all-disabled from no channels", async () => {
    const withoutAnything = await escolherSessaoParaEnvio(databaseOfFake([]), "org-1");
    expect(withoutAnything).toEqual({ id: null, todosDesligados: false });

    const allDisabled = await escolherSessaoParaEnvio(
      databaseOfFake([OFF, { ...SOCIAL, metadata: { disabled: true } }]),
      "org-1",
    );
    expect(allDisabled).toEqual({ id: null, todosDesligados: true });

    const withOneReady = await escolherSessaoParaEnvio(
      databaseOfFake([OFF, WHATSAPP]),
      "org-1",
    );
    expect(withOneReady).toEqual({ id: "whatsapp", todosDesligados: false });
  });
});
