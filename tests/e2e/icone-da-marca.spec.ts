import { test, expect } from "./helpers/test";

test.describe("the icon and title bear the installation branding", () => {
  test("the manifest uses the same installation name as the login metadata", async ({ page }) => {
    await page.goto("/login");
    const name = await page.locator('meta[name="application-name"]').getAttribute("content");
    expect(name).toBeTruthy();
    const response = await page.request.get("/manifest.webmanifest");
    expect(response.status()).toBe(200);
    const manifest = await response.json();
    expect(manifest.name).toBe(name);
    expect(manifest.short_name).toBe(name);
  });

  test("manifest offers real app icons before login", async ({ page }) => {
    await page.goto("/login");
    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual([
      "192x192",
      "512x512",
      "512x512",
    ]);
    expect(manifest.icons[2].purpose).toBe("maskable");
    for (const [index, side] of [192, 512, 512].entries()) {
      const response = await page.request.get(manifest.icons[index].src, { maxRedirects: 0 });
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toMatch(/^image\/png/);
      const png = await response.body();
      expect(png.readUInt32BE(16)).toBe(side);
      expect(png.readUInt32BE(20)).toBe(side);
    }
  });

  test("GET /icon responds image for those who didn't enter", async ({ request }) => {
    const res = await request.get("/icon", { maxRedirects: 0 });

    expect(
      res.status(),
      "esperava a imagem; 307 significa que /icon caiu no redirect para /login",
    ).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/^image\//);

    const body = await res.body();
    expect(body.byteLength).toBeGreaterThan(100);
    expect([...body.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  test("the <head> of the login declares the icon — this is what kills the request to /favicon.ico", async ({
    page,
  }) => {
    await page.goto("/login");
    const href = await page.locator('link[rel~="icon"]').first().getAttribute("href");
    expect(href, "nenhum <link rel=icon> no <head>").toBeTruthy();
    expect(new URL(href ?? "", "http://x").pathname).toBe("/icon");
  });

  test("the tab title inherits the resolved tag, and is the SAME as the screen shows", async ({
    page,
  }) => {
    await page.goto("/login");
    const titulo = await page.title();

    const married = /^Entrar · (.+)$/.exec(titulo);
    expect(married, `título fora do formato "Entrar · <marca>": ${titulo}`).not.toBeNull();

    const brandInTitulo = married?.[1] ?? "";
    expect(brandInTitulo.length).toBeGreaterThan(0);

    await expect(page.getByText(brandInTitulo, { exact: true }).first()).toBeVisible();
  });
});
