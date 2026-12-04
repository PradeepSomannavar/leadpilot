import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendTemplate } from "@/lib/channels/meta/send-template";
import type { TemplateBinding } from "@/lib/channels/meta/template-binding";

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: { name: string; language: string; components?: unknown[] }[] };

const ORDER = FIXTURE.data.find((t) => t.name === "jaspers_market_order_confirmation_v1")!;

const BINDING: TemplateBinding = {
  name: ORDER.name,
  language: ORDER.language,
  contractHash: "hash-vigente",
  values: { "1": "Rafael", "2": "DESK-001", "3": "30/07" },
};

const CURRENT = {
  name: ORDER.name,
  language: ORDER.language,
  contractHash: "hash-vigente",
  status: "APPROVED",
  components: ORDER.components,
};

const BASE = {
  phoneNumberId: "1103328999528818",
  token: "tok",
  graphVersion: "v22.0",
  to: "5531999998888",
};

function stubFetch(answer: unknown, ok = true) {
  const spy = vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 400,
    json: async () => answer,
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => vi.unstubAllGlobals());

describe("sendTemplate", () => {
  it("bind ok mounts the payload by buildComponents and sends", async () => {
    const spy = stubFetch({ messages: [{ id: "wamid.ABC" }] });
    const r = await sendTemplate({ ...BASE, binding: BINDING, current: CURRENT });

    expect(r).toEqual({ sent: true, externalId: "wamid.ABC" });

    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      template: { name: string; components: { type: string; parameters: unknown[] }[] };
    };
    expect(body.template.name).toBe(ORDER.name);
    expect(body.template.components).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "Rafael" },
          { type: "text", text: "DESK-001" },
          { type: "text", text: "30/07" },
        ],
      },
    ]);
  });

  it("bind STALE does not send — and says why, not a dumb false", async () => {
    const spy = stubFetch({});
    const r = await sendTemplate({
      ...BASE,
      binding: BINDING,
      current: { ...CURRENT, contractHash: "outro" },
    });
    expect(r).toEqual({ sent: false, reason: "stale" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("template disappeared from Meta does not send", async () => {
    const spy = stubFetch({});
    const r = await sendTemplate({ ...BASE, binding: BINDING, current: null });
    expect(r).toEqual({ sent: false, reason: "missing" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("unapproved template does not send", async () => {
    const spy = stubFetch({});
    const r = await sendTemplate({
      ...BASE,
      binding: BINDING,
      current: { ...CURRENT, status: "PENDING" },
    });
    expect(r).toEqual({ sent: false, reason: "not_approved" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("missing value DOES NOT become 132000 — it is barred before the call", async () => {


    const spy = stubFetch({});
    const r = await sendTemplate({
      ...BASE,
      binding: { ...BINDING, values: { "1": "Rafael" } },
      current: CURRENT,
    });
    expect(r).toEqual({ sent: false, reason: "missing_values", missing: ["2", "3"] });
    expect(spy).not.toHaveBeenCalled();
  });

  it("value with only spaces counts as missing", async () => {
    const spy = stubFetch({});
    const r = await sendTemplate({
      ...BASE,
      binding: { ...BINDING, values: { "1": "Rafael", "2": "   ", "3": "30/07" } },
      current: CURRENT,
    });
    expect(r).toMatchObject({ sent: false, reason: "missing_values", missing: ["2"] });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Meta error loads `details`, which says WHICH parameter diverged", async () => {
    stubFetch(
      {
        error: {
          code: 132000,
          message: "(#132000) Number of parameters does not match",
          error_data: { details: "body: number of localizable_params (2) does not match (3)" },
        },
      },
      false,
    );
    const r = await sendTemplate({ ...BASE, binding: BINDING, current: CURRENT });
    expect(r).toMatchObject({ sent: false, reason: "api_error", code: 132000 });
    if (r.sent || r.reason !== "api_error") throw new Error("inalcançável");
    expect(r.message).toContain("localizable_params");
  });

  const NAMED_COMPONENTS = [
    { type: "HEADER", format: "TEXT", text: "Olá {{primeiro_nome}}" },
    { type: "BODY", text: "Seu pedido {{pedido_id}} saiu." },
  ];
  const NAMED_CURRENT = {
    name: "pedido_saiu",
    language: "pt_BR",
    contractHash: "h-named",
    status: "APPROVED",
    parameter_format: "NAMED",
    components: NAMED_COMPONENTS,
  };
  const NAMED_VALUES = { "header:primeiro_nome": "João", pedido_id: "DESK-001" };

  it("template NAMED sends parameter_name in each textual parameter (header and body)", async () => {
    const spy = stubFetch({ messages: [{ id: "wamid.N" }] });
    const r = await sendTemplate({
      ...BASE,
      binding: {
        name: NAMED_CURRENT.name,
        language: NAMED_CURRENT.language,
        contractHash: NAMED_CURRENT.contractHash,
        values: NAMED_VALUES,
      },
      current: NAMED_CURRENT,
    });
    expect(r).toEqual({ sent: true, externalId: "wamid.N" });



    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      template: { components: { type: string; parameters: unknown[] }[] };
    };
    expect(body.template.components).toEqual([
      {
        type: "header",
        parameters: [{ type: "text", parameter_name: "primeiro_nome", text: "João" }],
      },
      {
        type: "body",
        parameters: [{ type: "text", parameter_name: "pedido_id", text: "DESK-001" }],
      },
    ]);
  });

  it("template NAMED with image HEADER: media without parameter_name, body with", async () => {
    const spy = stubFetch({ messages: [{ id: "wamid.M" }] });
    await sendTemplate({
      ...BASE,
      binding: {
        name: "pedido_foto",
        language: "pt_BR",
        contractHash: "h",
        values: { "header:1": "https://exemplo.test/foto.jpg", pedido_id: "DESK-002" },
      },
      current: {
        ...NAMED_CURRENT,
        name: "pedido_foto",
        contractHash: "h",
        parameter_format: "NAMED",
        components: [
          { type: "HEADER", format: "IMAGE" },
          { type: "BODY", text: "Seu pedido {{pedido_id}} saiu." },
        ],
      },
    });
    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      template: { components: { type: string; parameters: unknown[] }[] };
    };
    expect(body.template.components).toEqual([
      {
        type: "header",
        parameters: [{ type: "image", image: { link: "https://exemplo.test/foto.jpg" } }],
      },
      {
        type: "body",
        parameters: [{ type: "text", parameter_name: "pedido_id", text: "DESK-002" }],
      },
    ]);
  });

  it("POSITIONAL template continues without parameter_name — the legacy format does not change", async () => {


    const spy = stubFetch({ messages: [{ id: "wamid.P" }] });
    await sendTemplate({
      ...BASE,
      binding: {
        name: "pedido_saiu",
        language: "pt_BR",
        contractHash: "h-pos",
        values: { "header:primeiro_nome": "João", pedido_id: "DESK-003" },
      },
      current: {
        ...NAMED_CURRENT,
        contractHash: "h-pos",
        parameter_format: "POSITIONAL",
      },
    });
    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      template: { components: { type: string; parameters: unknown[] }[] };
    };
    expect(body.template.components).toEqual([
      { type: "header", parameters: [{ type: "text", text: "João" }] },
      { type: "body", parameters: [{ type: "text", text: "DESK-003" }] },
    ]);
  });

  it("template WITHOUT parameter does not send empty `components` — Meta refuses", async () => {
    const hello = FIXTURE.data.find((t) => t.name === "hello_world")!;
    const spy = stubFetch({ messages: [{ id: "wamid.X" }] });
    await sendTemplate({
      ...BASE,
      binding: { name: hello.name, language: hello.language, contractHash: "h", values: {} },
      current: {
        name: hello.name,
        language: hello.language,
        contractHash: "h",
        status: "APPROVED",
        components: hello.components,
      },
    });
    const body = JSON.parse(spy.mock.calls[0]![1].body as string) as {
      template: Record<string, unknown>;
    };
    expect(body.template).not.toHaveProperty("components");
  });
});
