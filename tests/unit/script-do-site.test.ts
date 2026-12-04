// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { CHAVES_DE_CAPTURA_GOOGLE } from "@/lib/plataformas-de-anuncio/google/metadados-da-campanha";

const source = readFileSync("public/rastreio/v1.js", "utf8");
const windows: JSDOM[] = [];
function site(query = "", stored?: string, extra = "", blocked = false) {
  const dom = new JSDOM(
    `<a id="target" href="https://wa.me/5511999999999?text=original">WhatsApp</a><a id="other" href="https://wa.me/5521888888888">Outro</a><a id="lookalike" href="https://wa.me.evil.test/5511999999999">Falso</a><script src="https://crm.example/rastreio/v1.js" data-org="loja" data-google-whatsapp="5511999999999" data-meta-whatsapp="5511999999999" ${extra}></script>`,
    { url: `https://site.example/${query}`, runScripts: "outside-only" },
  );
  windows.push(dom);
  const { window } = dom;
  const key = "rastreio:v1:https://crm.example:loja";
  if (stored) window.sessionStorage.setItem(key, stored);
  if (blocked)
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new Error("blocked");
      },
    });
  Object.defineProperty(window.document, "currentScript", {
    value: window.document.querySelector("script"),
  });
  const run = () => runInContext(source, dom.getInternalVMContext());
  run();
  return {
    dom,
    window,
    key,
    run,
    link: window.document.querySelector<HTMLAnchorElement>("#target")!,
  };
}
afterEach(() => {
  windows.splice(0).forEach((dom) => dom.window.close());
});

describe("public website script", () => {
  it("the page list follows the campaign keys that the server accepts", () => {
    for (const keyLocal of CHAVES_DE_CAPTURA_GOOGLE) expect(source).toContain(`"${keyLocal}"`);
  });
  it("preserves long decimal IDs and labels, discards macros and private data", () => {
    const { link, window, key } = site(`?${new URLSearchParams({
      gclid: "click-real",
      campaignid: "90071992547409930001",
      adgroupid: "456",
      ad_id: "789",
      google_customer_id: "1234567890",
      utm_campaign: "Pesquisa Rio",
      utm_adset: "Grupo Barra",
      utm_ad: "Anúncio A",
      creative: "{creative}",
      customerid: "gclid-nao-e-conta",
      utm_content: "https://site.example/privado",
      phone: "privado",
    })}`);
    expect(Object.fromEntries(new URL(link.href).searchParams)).toEqual({
      gclid: "click-real",
      campaignid: "90071992547409930001",
      adgroupid: "456",
      ad_id: "789",
      google_customer_id: "1234567890",
      utm_campaign: "Pesquisa Rio",
      utm_adset: "Grupo Barra",
      utm_ad: "Anúncio A",
    });
    expect(window.sessionStorage.getItem(key)).not.toContain("privado");
    expect(window.sessionStorage.getItem(key)).not.toContain("{creative}");
  });
  it.each(["gclid", "gbraid", "wbraid"])(
    "preserves %s, filters parameters and only changes the configured number",
    (name) => {
      const { window, link, key } = site(`?${name}=real-123&utm_campaign=oferta&email=privado`);
      const url = new URL(link.href);
      expect(url.origin + url.pathname).toBe("https://crm.example/api/v1/anuncios/google/loja");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        [name]: "real-123",
        utm_campaign: "oferta",
      });
      expect(window.sessionStorage.getItem(key)).not.toContain("privado");
      expect(window.document.querySelector("#other")!.getAttribute("href")).toBe(
        "https://wa.me/5521888888888",
      );
      expect(window.document.querySelector("#lookalike")!.getAttribute("href")).toContain(
        "evil.test",
      );
    },
  );
  it("retrieves the origin on the next page and sends UTMs to the site path", () => {
    const first = site("?utm_source=instagram&utm_campaign=oferta&utm_adset=grupo");
    const next = site("catalogo", first.window.sessionStorage.getItem(first.key)!);
    expect(next.link.href).toContain("/anuncios/meta/loja?");
    expect(new URL(next.link.href).searchParams.get("utm_adset")).toBe("grupo");
  });
  it("generic account parameter on a common page does not change the session origin", () => {
    const { link } = site("?customer_id=1234567890", JSON.stringify({ gclid: "clique-anterior", utm_campaign: "Previous" }));
    expect(Object.fromEntries(new URL(link.href).searchParams)).toEqual({ gclid: "clique-anterior", utm_campaign: "Previous" });
  });
  it("Non-Google UTM keeps previous truncation", () => {
    const { link } = site(`?utm_campaign=${"a".repeat(201)}`);
    expect(new URL(link.href).searchParams.get("utm_campaign")).toBe("a".repeat(200));
  });
  it("does not mix new campaigns with an old click", () => {
    const { link } = site(
      "?wbraid=novo",
      JSON.stringify({ gclid: "velho", utm_campaign: "antiga" }),
    );
    expect(new URL(link.href).searchParams.toString()).toBe("wbraid=novo");
  });
  it("without origin, with macro or corrupted storage keeps WhatsApp", () => {
    for (const query of ["", "?gclid=%7Bgclid%7D", "?gclid=%3Cscript%3E"]) {
      expect(site(query, "bad-json").link.href).toBe("https://wa.me/5511999999999?text=original");
    }
  });
  it("an invalid explicit source clears the previous one rather than reusing another click", () => {
    const { link, window, key } = site("?gclid=%7Bgclid%7D", JSON.stringify({ gclid: "antigo" }));
    expect(link.href).toBe("https://wa.me/5511999999999?text=original");
    expect(window.sessionStorage.getItem(key)).toBe("{}");
  });
  it("Storage blocked or turned off does not prevent capturing the current page", () => {
    expect(site("?gclid=real", undefined, "", true).link.href).toContain("gclid=real");
    const disabled = site("?gclid=real", undefined, 'data-storage="none"');
    expect(disabled.link.href).toContain("gclid=real");
    expect(disabled.window.sessionStorage.getItem(disabled.key)).toBeNull();
  });
  it("dynamic links, deletion and changes across the site do not generate a loop", async () => {
    const { window, link } = site("?gclid=real");
    const dynamic = window.document.createElement("a");
    dynamic.href = "https://api.whatsapp.com/send?phone=5511999999999";
    window.document.body.append(dynamic);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dynamic.href).toContain("/anuncios/google/");
    link.setAttribute("data-rastreio-ignorar", "");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(link.href).toBe("https://wa.me/5511999999999?text=original");
    dynamic.href = "https://example.org/";
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dynamic.href).toBe("https://example.org/");
  });
  it("two includes and keyboard clicks preserve a single capture", () => {
    const { window, link, run } = site("?gclid=primeiro");
    run();
    window.history.pushState({}, "", "/novo?wbraid=segundo");
    const event = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });

    link.addEventListener("click", (e) => {
      expect(e.defaultPrevented).toBe(false);
      e.preventDefault();
    });
    link.dispatchEvent(event);
    expect(new URL(link.href).searchParams.toString()).toBe("wbraid=segundo");
  });
});

describe("named link script", () => {
  const id = "11223344-1111-4111-8111-112233445566";
  const attrs = `data-link-id="${id}" data-whatsapp="5511999999999"`;
  it("captures organic click without changing the other number", () => {
    const { link, window } = site("", undefined, attrs);
    expect(link.href).toBe(`https://crm.example/api/v1/rastreio/${id}`);
    expect(window.document.querySelector<HTMLAnchorElement>("#other")!.href).toBe(
      "https://wa.me/5521888888888",
    );
  });
  it("preserves identifiers without private parameters", () => {
    const { link } = site("?gbraid=abc&utm_campaign=teste&email=privado", undefined, attrs);
    expect(new URL(link.href).searchParams.toString()).toBe("gbraid=abc&utm_campaign=teste");
  });
  it("Invalid UUID shuts down script instead of building arbitrary route", () => {
    expect(
      site("?gclid=real", undefined, 'data-link-id="../admin" data-whatsapp="5511999999999"').link
        .href,
    ).toContain("wa.me");
  });
});
