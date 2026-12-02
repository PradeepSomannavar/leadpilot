import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  esquecerSessaoDoWebhook,
  limparMemoriaDeSessoes,
  sessaoDoWebhook,
  TTL_MS,
  type LinhaDaSessao,
} from "./sessao-do-webhook";

const row: LinhaDaSessao = {
  id: "s1",
  organization_id: "o1",
  waha_session_name: "org_x",
  webhook_secret_encrypted: "cifrado",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};

function doubles(data: LinhaDaSessao | null = row, secret: string | null = "segredo") {
  const load = vi.fn(async () => ({ data, error: null }));
  const decrypt = vi.fn(async () => secret);
  return { carregar: load, decifrar: decrypt };
}

describe("Webhook session", () => {
  beforeEach(() => limparMemoriaDeSessoes());

  it("Within cache lifetime, the second webhook skips database access", async () => {
    const { carregar: loadLocal, decifrar: decryptLocal } = doubles();
    await sessaoDoWebhook("nome:org_x", loadLocal, decryptLocal, 1_000);
    const r = await sessaoDoWebhook("nome:org_x", loadLocal, decryptLocal, 1_000 + TTL_MS - 1);
    expect(r).toEqual({ ok: true, valor: { session: row, segredo: "segredo" } });
    expect(loadLocal).toHaveBeenCalledTimes(1);
    expect(decryptLocal).toHaveBeenCalledTimes(1);
  });

  it("After expiration, reads the database again", async () => {
    const { carregar: loadLocal2, decifrar: decryptLocal2 } = doubles();
    await sessaoDoWebhook("nome:org_x", loadLocal2, decryptLocal2, 1_000);
    await sessaoDoWebhook("nome:org_x", loadLocal2, decryptLocal2, 1_000 + TTL_MS);
    expect(loadLocal2).toHaveBeenCalledTimes(2);
  });

  it("Does not cache missing sessions so new channels do not lose events", async () => {
    const { carregar: loadLocal3, decifrar: decryptLocal3 } = doubles(null);
    expect(await sessaoDoWebhook("token:t", loadLocal3, decryptLocal3)).toEqual({ ok: true, valor: null });
    await sessaoDoWebhook("token:t", loadLocal3, decryptLocal3);
    expect(loadLocal3).toHaveBeenCalledTimes(2);
  });

  it("Does not cache query errors", async () => {
    const loadLocal4 = vi.fn(async () => ({ data: null, error: { message: "timeout" } }));
    const decryptLocal4 = vi.fn(async () => "x");
    expect(await sessaoDoWebhook("nome:org_x", loadLocal4, decryptLocal4)).toEqual({ ok: false, erro: "timeout" });
    await sessaoDoWebhook("nome:org_x", loadLocal4, decryptLocal4);
    expect(loadLocal4).toHaveBeenCalledTimes(2);
    expect(decryptLocal4).not.toHaveBeenCalled();
  });

  it("Caches credentialless sessions with null-decrypted placeholder: 10 events = 1 query", async () => {
    const { carregar: loadLocal5, decifrar: decryptLocal5 } = doubles(row, null);
    for (let i = 0; i < 10; i++) {
      const r = await sessaoDoWebhook("nome:org_x", loadLocal5, decryptLocal5, 1_000 + i);
      expect(r).toEqual({ ok: true, valor: { session: row, segredo: null } });
    }
    expect(loadLocal5).toHaveBeenCalledTimes(1);
    expect(decryptLocal5).toHaveBeenCalledTimes(1);
  });

  it("Does not cache throwing RPC decryption; the next event retries", async () => {
    const loadLocal6 = vi.fn(async () => ({ data: row, error: null }));
    const decryptLocal6 = vi.fn(async (): Promise<string | null> => {
      throw new Error("rpc fora");
    });
    expect(await sessaoDoWebhook("nome:org_x", loadLocal6, decryptLocal6)).toEqual({
      ok: true,
      valor: { session: row, segredo: null },
    });
    await sessaoDoWebhook("nome:org_x", loadLocal6, decryptLocal6);
    expect(loadLocal6).toHaveBeenCalledTimes(2);
    expect(decryptLocal6).toHaveBeenCalledTimes(2);
  });

  it("Forgetting forces the next database read after secret changes", async () => {
    const { carregar: loadLocal7, decifrar: decryptLocal7 } = doubles();
    await sessaoDoWebhook("nome:org_x", loadLocal7, decryptLocal7);
    esquecerSessaoDoWebhook("nome:org_x");
    await sessaoDoWebhook("nome:org_x", loadLocal7, decryptLocal7);
    expect(loadLocal7).toHaveBeenCalledTimes(2);
  });

  it("Different keys never mix", async () => {
    const a = doubles();
    const b = doubles({ ...row, id: "s2", organization_id: "o2" });
    await sessaoDoWebhook("nome:org_x", a.carregar, a.decifrar);
    const r = await sessaoDoWebhook("token:outro", b.carregar, b.decifrar);
    expect(r.ok && r.valor?.session.organization_id).toBe("o2");
  });
});
