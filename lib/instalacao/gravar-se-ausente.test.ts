import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  linhas: new Map<string, Record<string, unknown>>(),
  upserts: [] as Array<{ linha: Record<string, unknown>; opcoes: unknown }>,
  semCifra: false,
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  encryptKey: (v: string) => {
    if (h.semCifra) throw new Error("AI_CRED_AES_KEY ausente");
    return {
      ciphertext: Buffer.from(v),
      iv: Buffer.from("iv"),
      tag: Buffer.from("tag"),
      last4: v.slice(-4),
    };
  },
  decryptKey: (e: { ciphertext: Buffer }) => e.ciphertext.toString(),
  bufToBytea: (b: Buffer) => `\\x${b.toString("hex")}`,
  byteaToBuffer: (s: string) => Buffer.from(s.slice(2), "hex"),
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let key = "";
      const q = {
        upsert: async (row: Record<string, unknown>, options: { ignoreDuplicates?: boolean }) => {
          h.upserts.push({ linha: row, opcoes: options });
          const k = String(row.chave);
          if (!h.linhas.has(k) || !options.ignoreDuplicates) h.linhas.set(k, row);
          return { error: null };
        },
        select: () => q,
        eq: (_k: string, v: string) => ((key = v), q),
        abortSignal: () => q,
        maybeSingle: async () => ({ data: h.linhas.get(key) ?? null, error: null }),
      };
      return q;
    },
  }),
}));

import { gravarSeAusente } from "./config";

beforeEach(() => {
  h.linhas.clear();
  h.upserts.length = 0;
  h.semCifra = false;
});

describe("gravarSeAusente", () => {
  it("first write: encrypted, no plaintext, returns value", async () => {
    expect(await gravarSeAusente("SEGREDO_X", "valor-um", { ehSegredo: true })).toBe("valor-um");
    const [{ linha: row, opcoes: options }] = h.upserts as [{ linha: Record<string, unknown>; opcoes: unknown }];
    expect(options).toEqual({ onConflict: "chave", ignoreDuplicates: true });
    expect(row).toMatchObject({ chave: "SEGREDO_X", eh_segredo: true, semeado_do_env: false });
    expect(row).not.toHaveProperty("valor");
    expect(JSON.stringify(row)).not.toContain("valor-um");
  });

  it("second write does not overwrite: returns first stored value", async () => {
    await gravarSeAusente("SEGREDO_X", "valor-um", { ehSegredo: true });
    expect(await gravarSeAusente("SEGREDO_X", "valor-dois", { ehSegredo: true })).toBe("valor-um");
  });

  it("without encryption key nothing is stored", async () => {
    h.semCifra = true;
    expect(await gravarSeAusente("SEGREDO_X", "valor-um", { ehSegredo: true })).toBeNull();
    expect(h.upserts).toEqual([]);
  });
});
