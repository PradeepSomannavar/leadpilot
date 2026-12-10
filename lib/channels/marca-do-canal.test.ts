import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FLOORS, contrastRatio } from "@/lib/branding/contrast";
import { channelBranding, accessibleChannelLabel } from "@/lib/channels/channel-branding";
import { channelBrand } from "@/lib/channels/presentation";

const CSS = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

const CHANNELS = ["whatsapp", "instagram", "messenger", "telegram"] as const;

function blockOf(selector: string): Map<string, string> {
  const rows = CSS.split("\n");
  const start = rows.findIndex((l) => l.trim() === `${selector} {`);
  if (start === -1) throw new Error(`não achei o bloco \`${selector} {\` no globals.css`);
  const decls = new Map<string, string>();
  for (let i = start + 1; i < rows.length; i += 1) {
    const row = (rows[i] ?? "").trim();
    if (row === "}") return decls;
    if (!row.startsWith("--")) continue;
    const cutoff = row.indexOf(":");
    decls.set(row.slice(0, cutoff).trim(), row.slice(cutoff + 1).replace(/;$/, "").trim());
  }
  throw new Error(`o bloco \`${selector}\` não fecha`);
}

describe("Channel branding", () => {
  it("Each network has an icon, name and its own color token", () => {
    for (const channel of CHANNELS) {
      const brand = channelBranding(channel);
      expect(brand.id, channel).toBe(channel);
      expect(brand.Icone, `${channel} sem ícone`).not.toBeNull();
      expect(brand.cor).toBe(`var(--color-canal-${channel})`);
    }
  });

  it("Telegram, the issue example, is blue with its own logo", () => {
    expect(channelBranding("telegram").cor).toBe("var(--color-canal-telegram)");
    expect(channelBranding("telegram").rotulo).toBe("Telegram");
  });

  it("An unknown channel does not crash: neutral and WITHOUT an icon", () => {
    const brandLocal = channelBranding("orkut");
    expect(brandLocal.id).toBe("unknown");
    expect(brandLocal.Icone).toBeNull();
    expect(brandLocal.cor).toBe("var(--color-text-muted)");
  });

  it("A future network uses fallback without caller changes", () => {
    for (const name of ["tiktok", "", "WHATSAPP", "__proto__", "constructor"]) {
      expect(() => channelBranding(name)).not.toThrow();
      expect(channelBranding(name).Icone).toBeNull();
    }
    expect(channelBranding(undefined).id).toBe("unknown");
    expect(channelBranding(null).id).toBe("unknown");
  });

  it("channelBrand translates the Telegram network, not the transport", () => {
    expect(channelBrand({ provider: "zernio_social", social_platform: "telegram" })).toBe(
      "telegram",
    );
    expect(channelBrand({ provider: "zernio_social", social_platform: "tiktok" })).toBe("unknown");
  });
});

describe("Accessible channel label", () => {
  it("States the channel in English TEXT, not only color", () => {
    expect(accessibleChannelLabel(channelBranding("whatsapp"), "en")).toBe("Channel: WhatsApp");
  });

  it("Without a known channel, uses a generic label, not a duplicated channel label", () => {
    expect(accessibleChannelLabel(channelBranding("orkut"), "en")).toBe("Channel");
  });

});

describe("Channel color tokens in globals.css", () => {
  it("Exist in :root, light and dark scopes with the same list", () => {
    const root = blockOf(":root");
    const light = blockOf('[data-theme="light"]');
    const dark = blockOf('[data-theme="dark"]');
    for (const channelLocal of CHANNELS) {
      const token = `--color-canal-${channelLocal}`;
      expect(root.get(token), `${token} ausente no :root`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(light.get(token)).toBe(root.get(token));
      expect(dark.get(token), `${token} ausente no escuro`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("Each color is readable against its OWN theme background at the 3:1 component threshold", () => {
    for (const [selectorLocal, theme] of [
      [":root", "claro"],
      ['[data-theme="dark"]', "escuro"],
    ] as const) {
      const block = blockOf(selectorLocal);
      const background = block.get("--color-bg");
      expect(background, `${selectorLocal} sem --color-bg`).toMatch(/^#[0-9a-f]{6}$/i);
      for (const channelLocal2 of CHANNELS) {
        const color = block.get(`--color-canal-${channelLocal2}`)!;
        const reason = contrastRatio(color, background!);
        expect(reason, `${channelLocal2} no tema ${theme}: ${color} sobre ${background} = ${reason.toFixed(2)}:1`).
          toBeGreaterThanOrEqual(FLOORS.componente);
      }
    }
  });

  it("Dark is not copied from light: every channel has a theme-specific tone", () => {
    const lightLocal = blockOf(":root");
    const darkLocal = blockOf('[data-theme="dark"]');
    for (const channelLocal3 of CHANNELS) {
      expect(darkLocal.get(`--color-canal-${channelLocal3}`)).not.toBe(lightLocal.get(`--color-canal-${channelLocal3}`));
    }
  });
});
