import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  TTL_DO_CACHE_MS,
  ehNumeroInternoDeAviso,
  ehOChatDoAviso,
  lerNumeroInternoDeAviso,
  limparCacheDoNumeroInterno,
} from "@/lib/escalacao/numero-interno-de-aviso";

const ORG = "11111111-1111-4111-8111-111111111111";


function fakeDb(row: Record<string, unknown> | null) {
  let readings = 0;
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => {
      readings += 1;
      return { data: row, error: null };
    },
  };
  return {
    db: { from: () => builder } as unknown as SupabaseClient,
    leituras: () => readings,
  };
}

beforeEach(() => {
  limparCacheDoNumeroInterno();
});

describe("ehOChatDoAviso — the pure rule", () => {
  const cfg = { destino: "+5531998966398", jid: "224466@lid" };

  it("home the exact phone number", () => {
    expect(ehOChatDoAviso({ kind: "phone", phone: "+5531998966398", lid: null }, cfg)).toBe(true);
  });

  it("matches the OTHER spelling of the ninth digit — the same person, two records", () => {
    expect(ehOChatDoAviso({ kind: "phone", phone: "+553198966398", lid: null }, cfg)).toBe(true);
  });

  it("does not match another number", () => {
    expect(ehOChatDoAviso({ kind: "phone", phone: "+5511988887777", lid: null }, cfg)).toBe(false);
  });

  it("home the identifier opaque by the JID that the transport resolved", () => {
    expect(ehOChatDoAviso({ kind: "lid", phone: null, lid: "224466" }, cfg)).toBe(true);
    expect(ehOChatDoAviso({ kind: "lid", phone: null, lid: "999999" }, cfg)).toBe(false);
  });

  it("without engraved JID, the opaque identifier DOES NOT match — and that is the declared hole", () => {
    expect(
      ehOChatDoAviso({ kind: "lid", phone: null, lid: "224466" }, { destino: "+5531998966398", jid: null }),
    ).toBe(false);
  });

  it("@lid with the alternative payload phone number via phone, even without JID", () => {


    expect(
      ehOChatDoAviso({ kind: "lid", phone: "+5531998966398", lid: "224466" }, { destino: "+5531998966398", jid: "5531998966398@c.us" }),
    ).toBe(true);
    expect(
      ehOChatDoAviso({ kind: "lid", phone: "+5511988887777", lid: "777" }, { destino: "+5531998966398", jid: "5531998966398@c.us" }),
    ).toBe(false);
  });

  it("no configuration, nothing home", () => {
    expect(ehOChatDoAviso({ kind: "phone", phone: "+5531998966398", lid: null }, { destino: null, jid: null })).toBe(
      false,
    );
  });

  it("group and unknown format never marry", () => {
    expect(ehOChatDoAviso({ kind: "group", phone: null, lid: null }, cfg)).toBe(false);
    expect(ehOChatDoAviso({ kind: "unknown", phone: null, lid: null }, cfg)).toBe(false);
  });
});

describe("readNumeroInternalOfAviso — the hot read", () => {
  it("READING IGNORE `ligado`: configured number is internal even with the warning paused", async () => {
    const { db } = fakeDb({ telefone_destino: "+5531998966398", destino_jid: null, ligado: false });
    const cfg = await lerNumeroInternoDeAviso(db, ORG);
    expect(cfg.destino).toBe("+5531998966398");
    expect(await ehNumeroInternoDeAviso(db, ORG, { kind: "phone", phone: "+5531998966398", lid: null })).toBe(
      true,
    );
  });

  it("organization without configuration returns empty and matches nothing", async () => {
    const { db } = fakeDb(null);


    expect(await lerNumeroInternoDeAviso(db, ORG)).toEqual({
      destino: null,
      jid: null,
      respostaWhatsappHabilitada: false,
      sessaoId: null,
      destinoModo: null,
      whatsappsDaEquipe: null,
    });
    expect(await ehNumeroInternoDeAviso(db, ORG, { kind: "phone", phone: "+5531998966398", lid: null })).toBe(
      false,
    );
  });

  it("the second reading at the same time DOES NOT go to the bank", async () => {


    const { db, leituras: readings } = fakeDb({ telefone_destino: "+5531998966398", destino_jid: null });
    await lerNumeroInternoDeAviso(db, ORG);
    await lerNumeroInternoDeAviso(db, ORG);
    expect(readings()).toBe(1);
  });

  it("the cache expires in 30 s — changing the number doesn't take half an hour to do it", async () => {
    const { db, leituras: readings } = fakeDb({ telefone_destino: "+5531998966398", destino_jid: null });
    const base = Date.now();
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(base);
    await lerNumeroInternoDeAviso(db, ORG);
    clock.mockReturnValue(base + TTL_DO_CACHE_MS - 1);
    await lerNumeroInternoDeAviso(db, ORG);
    expect(readings(), "o cache expirou cedo demais").toBe(1);
    clock.mockReturnValue(base + TTL_DO_CACHE_MS + 1);
    await lerNumeroInternoDeAviso(db, ORG);
    expect(readings(), "o cache não expirou — número trocado continuaria valendo").toBe(2);
    clock.mockRestore();
  });

  it("the cache is BY ORGANIZATION — the number of one does not account for the other", async () => {
    const { db, leituras: readings } = fakeDb({ telefone_destino: "+5531998966398", destino_jid: null });
    await lerNumeroInternoDeAviso(db, ORG);
    await lerNumeroInternoDeAviso(db, "22222222-2222-4222-8222-222222222222");
    expect(readings()).toBe(2);
  });

  it("read failure does NOT become `é interno` — the safe outcome is for the message to pass", async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: async () => ({ data: null, error: { message: "boom" } }),
    };
    const db = { from: () => builder } as unknown as SupabaseClient;
    expect(await ehNumeroInternoDeAviso(db, ORG, { kind: "phone", phone: "+5531998966398", lid: null })).toBe(
      false,
    );
  });
});
