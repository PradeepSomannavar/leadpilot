import { describe, expect, it } from "vitest";

import { linhaDoEspelho } from "@/lib/channels/linha-do-espelho";

const ORG = "org-1";
const OFFICIAL = "sessao-oficial";
const PARTNER = "sessao-parceiro";
const WABA = "waba-oficial";

type Row = Record<string, unknown>;


function database(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => {
      const filters: Array<(l: Row) => boolean> = [];
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => (filters.push((l) => l[col] === val), q),
        is: (col: string, val: null) => (filters.push((l) => l[col] === val), q),
        maybeSingle: async () => {
          const achadas = (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
          if (achadas.length > 1) return { data: null, error: { message: "multiple rows" } };
          return { data: achadas[0] ?? null, error: null };
        },
      };
      return q;
    },
  } as never;
}

const sessions: Row[] = [
  { organization_id: ORG, id: OFFICIAL, provider: "meta_cloud", meta_waba_id: WABA },
  { organization_id: ORG, id: PARTNER, provider: "datafy", meta_waba_id: null },
];

const template = (over: Row): Row => ({
  organization_id: ORG,
  name: "retomada",
  language: "pt_BR",
  channel_session_id: null,
  waba_id: WABA,
  status: "APPROVED",
  ...over,
});

const search = (db: never, channelSessionId: string | null) =>
  linhaDoEspelho<Row>(db, "*", { organizationId: ORG, name: "retomada", language: "pt_BR", channelSessionId });

describe("defining the model for a connection", () => {
  it("official channel: find the sync line, recorded without connection, in the session's WABA", async () => {
    const r = await search(database({ channel_sessions: sessions, meta_templates: [template({})] }), OFFICIAL);
    expect(r.error).toBeNull();
    expect(r.data?.status).toBe("APPROVED");
  });

  it("official + partner with the same name: each connection finds its own line, without ambiguity", async () => {
    const db = database({
      channel_sessions: sessions,
      meta_templates: [template({}), template({ channel_session_id: PARTNER, waba_id: "waba-parceiro", status: "PENDING" })],
    });
    expect((await search(db, OFFICIAL)).data?.channel_session_id).toBeNull();
    expect((await search(db, PARTNER)).data?.status).toBe("PENDING");
  });

  it("partner WITHOUT own line never inherits the definition of the official channel", async () => {
    const r = await search(database({ channel_sessions: sessions, meta_templates: [template({})] }), PARTNER);
    expect(r.data).toBeNull();
  });

  it("orphan line without connection from another account (partner deleted) does not serve the official channel", async () => {
    const r = await search(
      database({ channel_sessions: sessions, meta_templates: [template({ waba_id: "waba-parceiro-apagado" })] }),
      OFFICIAL,
    );
    expect(r.data).toBeNull();
  });

  it("two official accounts with the same model: each session matches YOUR account, without ambiguity", async () => {
    const db = database({
      channel_sessions: [...sessions, { organization_id: ORG, id: "sessao-2", provider: "meta_cloud", meta_waba_id: "waba-2" }],
      meta_templates: [template({}), template({ waba_id: "waba-2", status: "PAUSED" })],
    });
    expect((await search(db, OFFICIAL)).data?.status).toBe("APPROVED");
    expect((await search(db, "sessao-2")).data?.status).toBe("PAUSED");
  });

  it("ANOTHER organization's line never works - neither the connected one nor the unconnected one", async () => {
    const db = database({
      channel_sessions: sessions,
      meta_templates: [template({ organization_id: "org-2", channel_session_id: OFFICIAL }), template({ organization_id: "org-2" })],
    });
    expect((await search(db, OFFICIAL)).data).toBeNull();
    expect((await search(db, null)).data).toBeNull();
  });

  it("no connection (base prior to 0144): search as always", async () => {
    const r = await search(database({ meta_templates: [template({})] }), null);
    expect(r.data?.status).toBe("APPROVED");
  });
});
