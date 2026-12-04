import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const credsRef: { current: unknown } = { current: null };
vi.mock("@/lib/channels/zernio/credentials", () => ({
  resolveZernioCreds: async () => credsRef.current,
  zernioCredsFromEnv: () => credsRef.current,
}));

import { zernioTemplateOps } from "@/lib/channels/zernio/templates";
import { capabilitiesOf } from "@/lib/channels/capabilities";

const CREDS = {
  accountId: "acc_1",
  apiKey: "sk_test",
  baseUrl: "https://zernio.com/api",
  source: "session" as const,
};

const ORG = "00000000-0000-4000-8000-000000000236";

const responde = (payload: unknown, ok = true, status = 200) =>
  fetchMock.mockResolvedValueOnce({ ok, status, statusText: "x", json: async () => payload });

const last = () => ({
  url: String(fetchMock.mock.calls.at(-1)?.[0] ?? ""),
  init: (fetchMock.mock.calls.at(-1)?.[1] ?? {}) as { method?: string; body?: string },
});
const body = () => JSON.parse(last().init.body ?? "{}") as Record<string, unknown>;

beforeEach(() => {
  fetchMock.mockReset();
  credsRef.current = CREDS;
});

describe("capability", () => {
  it("the channel declares that it KNOWS how to manage settings — that's what the screen asks", () => {
    expect(capabilitiesOf("zernio").canManageTemplates).toBe(true);
  });

  it("the QR channel declares that NO — there is no WABA behind", () => {
    expect(capabilitiesOf("waha").canManageTemplates).toBe(false);
  });

  it("is distinct from requiresTemplates: requiring a template and being able to create it are different things", () => {
    const qr = capabilitiesOf("waha");
    expect(qr.requiresTemplates).toBe(false);
    expect(qr.canManageTemplates).toBe(false);

    const bsp = capabilitiesOf("zernio");
    expect(bsp.requiresTemplates).toBe(true);
    expect(bsp.canManageTemplates).toBe(true);
  });
});

describe("list", () => {
  it("translates into neutral vocabulary, without inventing fields", async () => {
    responde({
      templates: [
        {
          name: "cuenta_activa",
          language: "es",
          status: "APPROVED",
          category: "UTILITY",
          components: [{ type: "BODY" }],
        },
      ],
    });
    const t = await zernioTemplateOps.list({ organizationId: ORG, sessionRef: "acc_1" });
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ name: "cuenta_activa", language: "es", status: "APPROVED" });
  });

  it("unknown status does NOT explode — platform vocabulary is open", async () => {
    responde({ templates: [{ name: "x", language: "es", status: "ALGO_NOVO", components: [] }] });
    const t = await zernioTemplateOps.list({ organizationId: ORG, sessionRef: "acc_1" });
    expect(t[0]!.status).toBe("ALGO_NOVO");
  });

  it("response without templates returns empty list, not undefined", async () => {
    responde({});
    await expect(
      zernioTemplateOps.list({ organizationId: ORG, sessionRef: "acc_1" }),
    ).resolves.toEqual([]);
  });
});

describe("create — the upper/lower case asymmetry", () => {
  it("normalizes the `type` of components to lowercase when WRITING", async () => {
    responde({ template: { name: "t", language: "es", status: "PENDING", components: [] } });
    await zernioTemplateOps.create({
      organizationId: ORG,
      sessionRef: "acc_1",
      draft: {
        name: "t",
        language: "es",
        category: "UTILITY",
        components: [
          { type: "BODY", text: "oi" },
          { type: "FOOTER", text: "rodapé" },
        ],
      },
    });
    const comps = body().components as { type: string }[];
    expect(comps.map((c) => c.type)).toEqual(["body", "footer"]);
  });

  it("preserves ALL the rest of the component — only the `type` key is touched", async () => {
    responde({ template: {} });
    await zernioTemplateOps.create({
      organizationId: ORG,
      sessionRef: "acc_1",
      draft: {
        name: "t",
        language: "es",
        category: "UTILITY",
        components: [{ type: "BODY", text: "oi {{1}}", example: { body_text: [["M"]] } }],
      },
    });
    expect((body().components as Record<string, unknown>[])[0]).toEqual({
      type: "body",
      text: "oi {{1}}",
      example: { body_text: [["M"]] },
    });
  });

  it("also normalizes the `type` of the BUTTONS — the discriminator is repeated one level below", async () => {

    responde({ template: {} });
    await zernioTemplateOps.create({
      organizationId: ORG,
      sessionRef: "acc_1",
      draft: {
        name: "t",
        language: "es",
        category: "UTILITY",
        components: [
          { type: "BODY", text: "oi" },
          {
            type: "BUTTONS",
            buttons: [
              { type: "QUICK_REPLY", text: "Sí, confirmo" },
              { type: "URL", text: "View", url: "https://x" },
            ],
          },
        ],
      },
    });
    expect((body().components as Record<string, unknown>[])[1]).toEqual({
      type: "buttons",
      buttons: [
        { type: "quick_reply", text: "Sí, confirmo" },
        { type: "url", text: "View", url: "https://x" },
      ],
    });
  });

  it("component without `type` passes intact instead of breaking", async () => {
    responde({ template: {} });
    await zernioTemplateOps.create({
      organizationId: ORG,
      sessionRef: "acc_1",
      draft: { name: "t", language: "es", category: "UTILITY", components: [{ texto: "x" }, null] },
    });
    expect(body().components).toEqual([{ texto: "x" }, null]);
  });

  it("send accountId, name, category and language", async () => {
    responde({ template: {} });
    await zernioTemplateOps.create({
      organizationId: ORG,
      sessionRef: "acc_1",
      draft: { name: "t", language: "es", category: "MARKETING", components: [] },
    });
    expect(body()).toMatchObject({
      accountId: "acc_1",
      name: "t",
      language: "es",
      category: "MARKETING",
    });
    expect(last().init.method).toBe("POST");
  });
});

describe("update e remove", () => {
  it("update normalizes `type` the same as create — otherwise the round-trip breaks", async () => {
    responde({ template: {} });
    await zernioTemplateOps.update({
      organizationId: ORG,
      sessionRef: "acc_1",
      name: "t",
      language: "es",
      patch: { components: [{ type: "BODY", text: "novo" }] },
    });
    expect((body().components as { type: string }[])[0]!.type).toBe("body");
    expect(last().init.method).toBe("PATCH");
  });

  it("remove uses DELETE and escapes the name in the URL", async () => {
    responde({ success: true });
    await zernioTemplateOps.remove({
      organizationId: ORG,
      sessionRef: "acc_1",
      name: "a/b",
      language: "es",
    });
    expect(last().init.method).toBe("DELETE");
    expect(last().url).toContain("a%2Fb");
  });
});

describe("platform errors", () => {
  it("the rule 'only edit if it was rejected' reaches the caller with its text", async () => {
    responde(
      { error: "Message templates can only be edited if they have been rejected." },
      false,
      400,
    );
    await expect(
      zernioTemplateOps.update({
        organizationId: ORG,
        sessionRef: "acc_1",
        name: "t",
        language: "es",
        patch: { category: "UTILITY" },
      }),
    ).rejects.toThrow(/can only be edited/);
  });

  it("`code` enters the message — this is what tells the operator what to correct", async () => {
    responde({ error: "nome já usado", code: "TEMPLATE_EXISTS" }, false, 400);
    await expect(
      zernioTemplateOps.create({
        organizationId: ORG,
        sessionRef: "acc_1",
        draft: { name: "t", language: "es", category: "UTILITY", components: [] },
      }),
    ).rejects.toThrow(/TEMPLATE_EXISTS/);
  });

  it("without credential fails naming the reason, without touching the network", async () => {
    credsRef.current = null;
    await expect(
      zernioTemplateOps.list({ organizationId: ORG, sessionRef: "acc_1" }),
    ).rejects.toThrow(/zernio_not_configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the provider's 8/28 changelog", () => {
  it("PATCH takes `language` in the body — with variants, editing without language gets the wrong one right", async () => {
    responde({ template: {} });
    await zernioTemplateOps.update({
      organizationId: ORG,
      sessionRef: "acc_1",
      name: "promo",
      language: "es",
      patch: { category: "UTILITY" },
    });
    expect(body().language).toBe("es");
  });

  it("DELETE always names the variant — without language, the API deletes ALL", async () => {
    responde({ success: true });
    await zernioTemplateOps.remove({
      organizationId: ORG,
      sessionRef: "acc_1",
      name: "promo",
      language: "es",
    });
    expect(last().url).toContain("language=es");
  });
});
