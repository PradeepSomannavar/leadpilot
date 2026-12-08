// @vitest-environment node
import { describe, expect, it } from "vitest";

import { readSizeLimitedBody } from "./corpo-com-teto";

const URL_ = "http://localhost/api/v1/qualquer";


function inParts(...parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(control) {
      for (const part of parts) control.enqueue(encoder.encode(part));
      control.close();
    },
  });
}

function request(body: BodyInit | null, headers: Record<string, string>): Request {
  return new Request(URL_, {
    method: "POST",
    body: body,
    headers,

    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  } as RequestInit);
}

async function code(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

describe("lerCorpoComTeto", () => {
  it("without content-length and with a small body, accepts (chunked send, HTTP/2)", async () => {
    const r = await readSizeLimitedBody(request(inParts("o", "i"), {}), 100, { requestId: "r" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await r.corpo.text()).toBe("oi");
  });

  it("without content-length and above the cap, returns 413 by counting", async () => {
    const r = await readSizeLimitedBody(
      request(inParts("a".repeat(60), "b".repeat(60)), {}),
      100,
      { requestId: "r" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(413);
    expect(await code(r.response)).toBe("payload_too_large");
  });

  it.each(["abc", "-1", "1.5", "1e3", ""])("invalid content-length (%j) → 400", async (value) => {
    const r = await readSizeLimitedBody(request("x", { "content-length": value }), 100, {
      requestId: "r",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(400);
    expect(await code(r.response)).toBe("invalid_request");
  });

  it("declared size above cap → 413 without reading the body", async () => {
    let readValue = false;

    const bodyLocal = new ReadableStream<Uint8Array>(
      {
        pull() {
          readValue = true;
        },
      },
      { highWaterMark: 0 },
    );
    const r = await readSizeLimitedBody(request(bodyLocal, { "content-length": "101" }), 100, {
      requestId: "r",
      acimaDoTeto: "Grande demais.",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(413);
    const body = (await r.response.json()) as { error: { code: string; message: string } };
    expect(body.error).toMatchObject({ code: "payload_too_large", message: "Grande demais." });
    expect(readValue).toBe(false);
  });

  it("at the exact limit, passes with intact text", async () => {
    const text = "a".repeat(100);
    const r = await readSizeLimitedBody(request(text, { "content-length": "100" }), 100, {
      requestId: "r",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await r.corpo.text()).toBe(text);
  });

  it("stream larger than declared → 413 even below cap", async () => {
    const r = await readSizeLimitedBody(
      request(inParts("aaaa", "bbbb", "cccc"), { "content-length": "5" }),
      100,
      { requestId: "r", codigo: "codigo_da_rota" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(413);
    expect(await code(r.response)).toBe("codigo_da_rota");
  });

  it("reading multipart returns formData with the file", async () => {
    const form = new FormData();
    form.append("file", new File(["conteudo"], "a.txt", { type: "text/plain" }));
    form.append("campo", "valor");
    const serialized = new Response(form);
    const bytes = new Uint8Array(await serialized.arrayBuffer());
    const r = await readSizeLimitedBody(
      request(bytes, {
        "content-type": serialized.headers.get("content-type") ?? "",
        "content-length": String(bytes.byteLength),
      }),
      10_000,
      { requestId: "r" },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const readValue = await r.corpo.formData();
    expect(readValue.get("campo")).toBe("valor");
    const file = readValue.get("file");
    expect(file).toBeInstanceOf(File);
    expect(await (file as File).text()).toBe("conteudo");
  });

});
