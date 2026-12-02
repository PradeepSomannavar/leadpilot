import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

const network = vi.hoisted(() => ({ opcoes: [] as Array<{ agent?: unknown }> }));

vi.mock("node:dns/promises", () => {
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  return { lookup, default: { lookup } };
});

vi.mock("node:https", () => {
  const request = (_url: URL, options: { agent?: unknown }) => {
    network.opcoes.push(options);
    const req = {
      on(event: string, listen: (errorLocal: Error) => void) {
        if (event === "error") queueMicrotask(() => listen(new Error("sem rede no teste")));
        return req;
      },
      end() {},
      destroy() {},
    };
    return req;
  };
  return { request, default: { request } };
});

import {
  baixarImagemSegura,
  guardarImagemNaConversa,
  lerComTeto,
  TETO_DE_BYTES_DA_IMAGEM,
  type DepsDeDownload,
  type RespostaDeRede,
} from "./baixar-imagem-segura";




const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(16, 1)]);
const IP_AUDIENCE = "93.184.216.34";

function reply(
  parts: Buffer[],
  optionsLocal: { status?: number; contentType?: string | undefined } = {},
) {
  const counter = { lidos: 0, descartado: false };
  const body = (async function* () {
    for (const part of parts) {
      counter.lidos += 1;
      yield part;
    }
  })();
  const resp: RespostaDeRede = {
    status: optionsLocal.status ?? 200,
    contentType: "contentType" in optionsLocal ? optionsLocal.contentType : "image/jpeg",
    corpo: body,
    descartar: () => {
      counter.descartado = true;
    },
  };
  return { resp, contador: counter };
}

function deps(resp: RespostaDeRede, ips: string[] = [IP_AUDIENCE]) {
  const requestLocal = vi.fn(async () => resp);
  const resolve = vi.fn(async () => ips.map((address) => ({ address, family: 4 })));
  return { deps: { requisitar: requestLocal, resolver: resolve } as DepsDeDownload, requisitar: requestLocal, resolver: resolve };
}

const URL_JPG = "https://exemplo.test/receitas/casa-1.jpg";

describe("baixarImagemSegura — the validated IP is the connection IP, without rebinding", () => {
  it("resolves ONCE and connects to the checked IP using the URL hostname", async () => {
    const { resp } = reply([JPEG]);
    const requestLocal2 = vi.fn(async () => resp);

    const resolveLocal = vi
      .fn()
      .mockResolvedValueOnce([{ address: IP_AUDIENCE, family: 4 }])
      .mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);

    const r = await baixarImagemSegura(URL_JPG, { requisitar: requestLocal2, resolver: resolveLocal } as DepsDeDownload);

    expect(resolveLocal).toHaveBeenCalledTimes(1);
    expect(requestLocal2).toHaveBeenCalledTimes(1);
    const args = (requestLocal2.mock.calls[0] as unknown as [unknown])[0] as { url: URL; ip: string; family: number; timeoutMs: number };
    expect(args.ip).toBe(IP_AUDIENCE);
    expect(args.family).toBe(4);
    expect(args.url.hostname).toBe("exemplo.test");
    expect(args.timeoutMs).toBe(8000);
    expect(r.ok).toBe(true);
  });
});

describe("baixarImagemSegura — the real request", () => {
  it("does not use the global pool: a connection pinned to a validated IP cannot serve another request", async () => {
    network.opcoes.length = 0;
    const r = await baixarImagemSegura("https://exemplo.test/x.jpg");
    expect(r).toEqual({ ok: false, motivo: "download_falhou" });
    expect(network.opcoes).toHaveLength(1);
    expect(network.opcoes[0]!.agent).toBe(false);
  });
});

describe("baixarImagemSegura — rejects internal destinations before connecting", () => {
  it.each([
    ["metadado de nuvem (literal)", "http://169.254.169.254/x.jpg"],
    ["localhost", "http://localhost/x.png"],
    ["IP privado literal", "https://10.0.0.5/x.webp"],
    ["IPv6 literal", "https://[::1]/x.jpg"],

    ["faixa compartilhada (literal)", "https://100.64.0.1/x.jpg"],
    ["metadado em faixa compartilhada (literal)", "https://100.100.100.200/x.jpg"],
    ["faixa de benchmark (literal)", "https://198.18.0.1/x.jpg"],
    ["multicast (literal)", "https://224.0.0.1/x.jpg"],
  ])("rejects %s without resolving or connecting", async (_name, url) => {
    const { resp } = reply([JPEG]);
    const { deps: d, requisitar: requestLocal3, resolver: resolveLocal2 } = deps(resp);
    const r = await baixarImagemSegura(url, d);
    expect(r.ok).toBe(false);
    expect(requestLocal3).not.toHaveBeenCalled();
    expect(resolveLocal2).not.toHaveBeenCalled();
  });

  it.each([
    ["metadado de nuvem", ["169.254.169.254"]],
    ["rede do compose", ["10.0.0.5"]],
    ["loopback", ["127.0.0.1"]],
    ["IPv6 loopback", ["::1"]],
    ["um interno entre públicos", [IP_AUDIENCE, "10.0.0.5", "93.184.216.35"]],
  ])("rejects a public domain resolving to %s", async (_nameLocal, ips) => {
    const { resp } = reply([JPEG]);
    const { deps: d, requisitar: requestLocal4 } = deps(resp, ips);
    const r = await baixarImagemSegura(URL_JPG, d);
    expect(r).toEqual({ ok: false, motivo: "destino_interno" });
    expect(requestLocal4).not.toHaveBeenCalled();
  });

  it("DNS failure means rejection, not a blind connection", async () => {
    const { resp } = reply([JPEG]);
    const requestLocal5 = vi.fn(async () => resp);
    const resolveLocal3 = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    const r = await baixarImagemSegura(URL_JPG, { requisitar: requestLocal5, resolver: resolveLocal3 } as DepsDeDownload);
    expect(r).toEqual({ ok: false, motivo: "dns_falhou" });
    expect(requestLocal5).not.toHaveBeenCalled();
  });
});

describe("baixarImagemSegura — never follows redirects", () => {
  it.each([301, 302, 307])("status %i becomes redirect_recusado, with a single request", async (status) => {
    const { resp, contador: counterLocal } = reply([], { status, contentType: undefined });
    const { deps: d, requisitar: requestLocal6 } = deps(resp);
    const r = await baixarImagemSegura(URL_JPG, d);
    expect(r).toEqual({ ok: false, motivo: "redirect_recusado" });
    expect(requestLocal6).toHaveBeenCalledTimes(1);
    expect(counterLocal.descartado).toBe(true);
  });

  it("only 200 passes: 404 becomes status_nao_200", async () => {
    const { resp } = reply([JPEG], { status: 404 });
    const { deps: d } = deps(resp);
    expect(await baixarImagemSegura(URL_JPG, d)).toEqual({ ok: false, motivo: "status_nao_200" });
  });
});

describe("baixarImagemSegura — checks declared type, extension and magic bytes", () => {
  it("content-type text/html at a .jpg URL becomes conteudo_nao_e_imagem", async () => {
    const { resp } = reply([JPEG], { contentType: "text/html" });
    const { deps: d } = deps(resp);
    expect(await baixarImagemSegura(URL_JPG, d)).toEqual({ ok: false, motivo: "conteudo_nao_e_imagem" });
  });

  it("content-type image/png at a .jpg URL conflicts with the extension", async () => {
    const { resp } = reply([JPEG], { contentType: "image/png" });
    const { deps: d } = deps(resp);
    expect(await baixarImagemSegura(URL_JPG, d)).toEqual({ ok: false, motivo: "conteudo_nao_e_imagem" });
  });

  it("rejects content-type image/png with JPEG bytes at a .png URL based on bytes", async () => {
    const { resp } = reply([JPEG], { contentType: "image/png" });
    const { deps: d } = deps(resp);
    expect(await baixarImagemSegura("https://exemplo.test/x.png", d)).toEqual({
      ok: false,
      motivo: "conteudo_nao_e_imagem",
    });
  });

  it("accepts content-type parameters (image/jpeg; charset=binary)", async () => {
    const { resp } = reply([JPEG], { contentType: "image/jpeg; charset=binary" });
    const { deps: d } = deps(resp);
    expect(await baixarImagemSegura(URL_JPG, d)).toEqual({ ok: true, bytes: JPEG, mime: "image/jpeg" });
  });

  it("accepts PNG and WebP with correct magic bytes", async () => {
    const png = reply([PNG], { contentType: "image/png" });
    expect(await baixarImagemSegura("https://exemplo.test/x.png", deps(png.resp).deps)).toEqual({
      ok: true,
      bytes: PNG,
      mime: "image/png",
    });
    const webp = reply([WEBP], { contentType: "image/webp" });
    expect(await baixarImagemSegura("https://exemplo.test/x.webp", deps(webp.resp).deps)).toEqual({
      ok: true,
      bytes: WEBP,
      mime: "image/webp",
    });
  });
});

describe("baixarImagemSegura — 5 MB cap: stops reading when exceeded", () => {
  it("an oversized body aborts without reading the rest", async () => {
    const chunk = Buffer.alloc(1024 * 1024, 0xff);
    const partsLocal = Array.from({ length: 10 }, () => chunk);
    const { resp, contador: counterLocal2 } = reply(partsLocal);
    const { deps: d } = deps(resp);
    const r = await baixarImagemSegura(URL_JPG, d);
    expect(r).toEqual({ ok: false, motivo: "imagem_grande_demais" });

    expect(counterLocal2.lidos).toBe(6);
    expect(counterLocal2.descartado).toBe(true);
  });

  it("lerComTeto accepts exactly the cap", async () => {
    const chunkLocal = Buffer.alloc(TETO_DE_BYTES_DA_IMAGEM, 1);
    const bodyLocal = (async function* () {
      yield chunkLocal;
    })();
    const r = await lerComTeto(bodyLocal, TETO_DE_BYTES_DA_IMAGEM, () => undefined);
    expect(r.ok).toBe(true);
  });
});

describe("baixarImagemSegura — network failure means rejection, not an exception", () => {
  it("a throwing requester becomes download_falhou", async () => {
    const requestLocal7 = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const resolveLocal4 = vi.fn(async () => [{ address: IP_AUDIENCE, family: 4 }]);
    const r = await baixarImagemSegura(URL_JPG, { requisitar: requestLocal7, resolver: resolveLocal4 } as DepsDeDownload);
    expect(r).toEqual({ ok: false, motivo: "download_falhou" });
  });
});

describe("guardarImagemNaConversa — content-based name, conversation path, 409 is fine", () => {
  function storage(errorLocal2: { message: string; statusCode?: string } | null) {
    const upload = vi.fn(async () => ({ error: errorLocal2 }));
    const from = vi.fn(() => ({ upload }));
    return { admin: { storage: { from } }, upload, from };
  }
  const T = "aaaaaaaa-0000-4000-8000-000000000001";
  const C = "cccccccc-0000-4000-8000-000000000001";

  it("writes whatsapp-media/<tenant>/<conversa>/externa-<hash>.jpg without upsert", async () => {
    const { admin, upload, from } = storage(null);
    const hash = createHash("sha256").update(JPEG).digest("hex").slice(0, 16);
    const r = await guardarImagemNaConversa(admin, { tenantId: T, conversationId: C, bytes: JPEG, mime: "image/jpeg" });
    expect(from).toHaveBeenCalledWith("whatsapp-media");
    expect(upload).toHaveBeenCalledWith(`${T}/${C}/externa-${hash}.jpg`, JPEG, {
      contentType: "image/jpeg",
      upsert: false,
    });
    expect(r).toEqual({ ok: true, storagePath: `${T}/${C}/externa-${hash}.jpg`, mime: "image/jpeg" });
  });

  it("409 (already exists) means success: the same image does not duplicate the file", async () => {
    const { admin } = storage({ message: "The resource already exists", statusCode: "409" });
    const r = await guardarImagemNaConversa(admin, { tenantId: T, conversationId: C, bytes: JPEG, mime: "image/jpeg" });
    expect(r.ok).toBe(true);
  });

  it("other Storage errors become storage_falhou", async () => {
    const { admin } = storage({ message: "bucket offline", statusCode: "500" });
    const r = await guardarImagemNaConversa(admin, { tenantId: T, conversationId: C, bytes: JPEG, mime: "image/jpeg" });
    expect(r).toEqual({ ok: false, motivo: "storage_falhou" });
  });

  it("rejects paths outside the conversation before uploading", async () => {
    const { admin, upload } = storage(null);
    const r = await guardarImagemNaConversa(admin, {
      tenantId: T,
      conversationId: "../outra",
      bytes: JPEG,
      mime: "image/jpeg",
    });
    expect(r).toEqual({ ok: false, motivo: "caminho_invalido" });
    expect(upload).not.toHaveBeenCalled();
  });
});
