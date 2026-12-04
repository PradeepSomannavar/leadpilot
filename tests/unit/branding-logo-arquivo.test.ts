import { describe, expect, it } from "vitest";

import {
  LOGO_BUCKET,
  pathMatchesPrefix,
  newLogoPath,
  LOGO_NAME_PATTERN,
  layerLogo,
  INSTALLATION_PREFIX,
  organizationPrefix,
  MAX_LOGO_SIZE,
  publicLogoUrl,
} from "@/lib/branding/logo";
import { extensionOf, sniffType, looksLikeSvg, canDelete } from "@/lib/branding/logo-arquivo";


const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

const JPEG_JFIF = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

const JPEG_EXIF = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x12, 0x34]);

function bytesOf(text: string): Uint8Array {
  return new Uint8Array([...text].map((c) => c.charCodeAt(0)));
}

const ORG = "11111111-1111-4111-8111-111111111111";
const NAME = "22222222-2222-4222-8222-222222222222.png";

describe("sniffType — the type comes from the bytes, never from what the client says", () => {
  it("recognizes PNG and both JPEG variants", () => {
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(JPEG_JFIF)).toBe("image/jpeg");
    expect(sniffType(JPEG_EXIF)).toBe("image/jpeg");
  });

  it("refuses what is NOT PNG or JPEG, including what only pretends to be", () => {


    expect(sniffType(bytesOf("GIF89a"))).toBeNull();
    expect(sniffType(bytesOf("%PDF-1.7"))).toBeNull();
    expect(sniffType(bytesOf("PK"))).toBeNull();
    expect(sniffType(bytesOf("RIFF____WEBPVP8 "))).toBeNull();
    expect(sniffType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(sniffType(new Uint8Array())).toBeNull();
  });

  it("a PNG renamed to .jpg remains PNG (the name decides nothing)", () => {

    expect(extensionOf(sniffType(PNG)!)).toBe("png");
    expect(extensionOf(sniffType(JPEG_JFIF)!)).toBe("jpg");
  });
});

describe("seemsSvg — the refusal that has its own phrase", () => {
  it("takes raw SVG, with XML declaration, with DOCTYPE and with BOM before", () => {
    expect(looksLikeSvg(bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(true);
    expect(looksLikeSvg(bytesOf('<?xml version="1.0"?><svg><script>alert(1)</script></svg>'))).toBe(
      true,
    );
    expect(looksLikeSvg(bytesOf('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">'))).toBe(true);
    expect(looksLikeSvg(bytesOf("﻿   \n<svg />"))).toBe(true);

    expect(looksLikeSvg(bytesOf("< SVG >"))).toBe(true);
  });

  it("DO NOT confuse real image with XML", () => {


    expect(looksLikeSvg(PNG)).toBe(false);
    expect(looksLikeSvg(JPEG_JFIF)).toBe(false);
  });

  it("an SVG with 2 KB of comment before the tag still gets caught", () => {
    const long = bytesOf(`<!--${"x".repeat(2048)}--><svg/>`);
    expect(looksLikeSvg(long)).toBe(false);
    expect(sniffType(long)).toBeNull();
  });
});

describe("pathBateWithPrefix / PodeApagar — the asserted prefix", () => {
  const prefix = organizationPrefix(ORG);

  it("accepts the path of the scope itself", () => {
    expect(pathMatchesPrefix(`${prefix}${NAME}`, prefix)).toBe(true);
    expect(pathMatchesPrefix(`platform/${NAME}`, INSTALLATION_PREFIX)).toBe(true);
    expect(canDelete(`${prefix}${NAME}`, prefix)).toBe(true);
  });

  it("REFUSE the path of another scope — it is the attack, and it is destructive", () => {
    expect(canDelete(`platform/${NAME}`, prefix)).toBe(false);
    expect(canDelete(`33333333-3333-4333-8333-333333333333/${NAME}`, prefix)).toBe(false);

    expect(canDelete(`${prefix}${NAME}`, INSTALLATION_PREFIX)).toBe(false);
  });

  it("REFUSES directory traversal and prefix that is just the beginning of the text", () => {
    expect(canDelete(`${prefix}../platform/${NAME}`, prefix)).toBe(false);
    expect(canDelete(`platform/../${prefix}${NAME}`, INSTALLATION_PREFIX)).toBe(false);


    expect(pathMatchesPrefix(`platform-outro/${NAME}`, INSTALLATION_PREFIX)).toBe(false);
    expect(pathMatchesPrefix(`platform/${NAME}`, "platform")).toBe(false);
  });

  it("REFUSE out-of-form name — extension, subfolder and invented uuid", () => {
    expect(canDelete(`platform/x.png`, INSTALLATION_PREFIX)).toBe(false);
    expect(canDelete(`platform/${NAME.replace(".png", ".svg")}`, INSTALLATION_PREFIX)).toBe(
      false,
    );
    expect(canDelete(`platform/sub/${NAME}`, INSTALLATION_PREFIX)).toBe(false);
    expect(canDelete(`platform/${NAME}.png`, INSTALLATION_PREFIX)).toBe(false);
  });

  it("empty or missing path is NOT erasable (there is nothing to erase)", () => {
    expect(canDelete(null, INSTALLATION_PREFIX)).toBe(false);
    expect(canDelete(undefined, INSTALLATION_PREFIX)).toBe(false);
    expect(canDelete("   ", INSTALLATION_PREFIX)).toBe(false);
  });

  it("the path that the GERA route passes through the assertion itself (vacuity guard)", () => {


    for (const prefixTested of [INSTALLATION_PREFIX, prefix]) {
      for (const ext of ["png", "jpg"] as const) {
        const generated = newLogoPath(prefixTested, ext);
        expect(canDelete(generated, prefixTested), generated).toBe(true);
        expect(LOGO_NAME_PATTERN.test(generated.slice(prefixTested.length)), generated).toBe(true);
      }
    }
  });
});

describe("urlPublicaDoLogo / logoDaCamada — what the layer shows", () => {
  it("assembles the public URL of the bucket, normalizing the remaining bar", () => {
    const expected = `https://p.supabase.co/storage/v1/object/public/${LOGO_BUCKET}/platform/${NAME}`;
    expect(publicLogoUrl(`platform/${NAME}`, "https://p.supabase.co")).toBe(expected);


    expect(publicLogoUrl(`platform/${NAME}`, "https://p.supabase.co/")).toBe(expected);
  });

  it("the uploaded FILE beats the pasted URL, within the same layer", () => {
    expect(layerLogo(`platform/${NAME}`, "https://cdn/antigo.png", "https://p.co")).toBe(
      `https://p.co/storage/v1/object/public/${LOGO_BUCKET}/platform/${NAME}`,
    );
  });

  it("without a file, the pasted URL is still valid — it is the rollback network", () => {
    expect(layerLogo(null, "https://cdn/antigo.png", "https://p.co")).toBe(
      "https://cdn/antigo.png",
    );
    expect(layerLogo("   ", "https://cdn/antigo.png", "https://p.co")).toBe(
      "https://cdn/antigo.png",
    );
  });

  it("without a Storage base, the path does NOT become a relative URL — it goes down to the bottom layer", () => {


    expect(layerLogo(`platform/${NAME}`, null, "")).toBeNull();
    expect(layerLogo(`platform/${NAME}`, "https://cdn/antigo.png", "")).toBe(
      "https://cdn/antigo.png",
    );
  });

  it("nothing configured is `null`, not empty string", () => {
    expect(layerLogo(null, null, "https://p.co")).toBeNull();
    expect(layerLogo(undefined, "  ", "https://p.co")).toBeNull();
  });
});

describe("the numbers that the code and the bank share", () => {
  it("the size ceiling is the same as the bucket's `file_size_limit`", () => {
    expect(MAX_LOGO_SIZE).toBe(524288);
  });

  it("the bucket does not carry the product brand in the name", () => {
    expect(LOGO_BUCKET).not.toMatch(/deskcomm/i);
  });
});
