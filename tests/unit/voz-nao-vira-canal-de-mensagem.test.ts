import { describe, expect, it } from "vitest";

import { listSelectableChannels } from "@/lib/channels/selectable";
import { sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";

type Row = Record<string, unknown>;

function databaseOfLie(rows: Row[]) {
  const calls: string[] = [];
  const construir = () => {
    let current = [...rows];
    let ceiling: number | null = null;
    const chain = {
      select: () => chain,
      order: (column: string) => {
        current = [...current].sort((a, b) =>
          String(a[column] ?? "").localeCompare(String(b[column] ?? "")),
        );
        return chain;
      },
      eq: (c: string, v: unknown) => {
        current = current.filter((l) => l[c] === v);
        return chain;
      },
      is: (c: string, v: unknown) => {
        current = current.filter((l) => (l[c] ?? null) === v);
        return chain;
      },
      in: (c: string, vs: unknown[]) => {
        calls.push(c);
        current = current.filter((l) => vs.includes(l[c]));
        return chain;
      },
      limit: (n: number) => {
        ceiling = n;
        return chain;
      },
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        ok({ data: ceiling === null ? current : current.slice(0, ceiling), error: null }),
    };
    return chain;
  };
  return { db: { from: () => construir() } as never, chamadas: calls };
}

const VOICE: Row = {
  id: "linha-de-voz",
  organization_id: "org",
  provider: "wacalls",
  display_name: null,
  phone_number: null,
  status: "WORKING",
  waha_session_name: null,
  archived_at: null,
  created_at: "2020-01-01T00:00:00Z",
};
const WHATSAPP: Row = {
  id: "numero-de-verdade",
  organization_id: "org",
  provider: "waha",
  display_name: "Comercial",
  phone_number: "5511999990000",
  status: "WORKING",
  waha_session_name: "org-comercial",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

describe("channel selector does not offer voice call line", () => {
  it("positive control: the message channel continues to be offered", async () => {
    const { db } = databaseOfLie([WHATSAPP]);
    const channels = await listSelectableChannels(db, "org");
    expect(channels.map((c) => c.id)).toEqual(["numero-de-verdade"]);
  });

  it("the voice disappears from the list, even though it is the oldest session in the organization", async () => {
    const { db } = databaseOfLie([VOICE, WHATSAPP]);
    const channels = await listSelectableChannels(db, "org");
    expect(channels.map((c) => c.id)).toEqual(["numero-de-verdade"]);

    expect(channels[0]?.id).not.toBe("linha-de-voz");
  });

  it("organization that ONLY paired voice has no channel to offer", async () => {
    const { db } = databaseOfLie([VOICE]);
    expect(await listSelectableChannels(db, "org")).toEqual([]);
  });
});

describe("automation does not send text over the voice call line", () => {
  it("positive control: chooses the WORKING message channel", async () => {
    const { db } = databaseOfLie([WHATSAPP]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBe("numero-de-verdade");
  });

  it("with voice and WhatsApp, choose WhatsApp even if the voice is older", async () => {
    const { db } = databaseOfLie([VOICE, WHATSAPP]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBe("numero-de-verdade");
  });

  it("voice only: returns null instead of a channel that does not deliver", async () => {


    const { db } = databaseOfLie([VOICE]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBeNull();
  });
});
