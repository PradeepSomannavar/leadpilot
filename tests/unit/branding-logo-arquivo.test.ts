import { describe, expect, it } from "vitest";

import {
  BUCKET_DE_LOGOS,
  caminhoBateComPrefixo,
  caminhoNovoDoLogo,
  FORMA_DO_NOME_DO_LOGO,
  logoDaCamada,
  PREFIXO_DA_INSTALACAO,
  prefixoDaOrganizacao,
  TAMANHO_MAXIMO_DO_LOGO,
  urlPublicaDoLogo,
} from "@/lib/branding/logo";
import { extensaoDe, farejarTipo, pareceSvg, podeApagar } from "@/lib/branding/logo-arquivo";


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
    expect(farejarTipo(PNG)).toBe("image/png");
    expect(farejarTipo(JPEG_JFIF)).toBe("image/jpeg");
    expect(farejarTipo(JPEG_EXIF)).toBe("image/jpeg");
  });

  it("refuses what is NOT PNG or JPEG, including what only pretends to be", () => {


    expect(farejarTipo(bytesOf("GIF89a"))).toBeNull();
    expect(farejarTipo(bytesOf("%PDF-1.7"))).toBeNull();
    expect(farejarTipo(bytesOf("PK"))).toBeNull();
    expect(farejarTipo(bytesOf("RIFF____WEBPVP8 "))).toBeNull();
    expect(farejarTipo(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(farejarTipo(new Uint8Array())).toBeNull();
  });

  it("a PNG renamed to .jpg remains PNG (the name decides nothing)", () => {

    expect(extensaoDe(farejarTipo(PNG)!)).toBe("png");
    expect(extensaoDe(farejarTipo(JPEG_JFIF)!)).toBe("jpg");
  });
});

describe("seemsSvg — the refusal that has its own phrase", () => {
  it("takes raw SVG, with XML declaration, with DOCTYPE and with BOM before", () => {
    expect(pareceSvg(bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(true);
    expect(pareceSvg(bytesOf('<?xml version="1.0"?><svg><script>alert(1)</script></svg>'))).toBe(
      true,
    );
    expect(pareceSvg(bytesOf('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">'))).toBe(true);
    expect(pareceSvg(bytesOf("﻿   \n<svg />"))).toBe(true);

    expect(pareceSvg(bytesOf("< SVG >"))).toBe(true);
  });

  it("DO NOT confuse real image with XML", () => {


    expect(pareceSvg(PNG)).toBe(false);
    expect(pareceSvg(JPEG_JFIF)).toBe(false);
  });

  it("an SVG with 2 KB of comment before the tag still gets caught", () => {
    const long = bytesOf(`<!--${"x".repeat(2048)}--><svg/>`);
    expect(pareceSvg(long)).toBe(false);
    expect(farejarTipo(long)).toBeNull();
  });
});

describe("pathBateWithPrefix / PodeApagar — the asserted prefix", () => {
  const prefix = prefixoDaOrganizacao(ORG);

  it("accepts the path of the scope itself", () => {
    expect(caminhoBateComPrefixo(`${prefix}${NAME}`, prefix)).toBe(true);
    expect(caminhoBateComPrefixo(`platform/${NAME}`, PREFIXO_DA_INSTALACAO)).toBe(true);
    expect(podeApagar(`${prefix}${NAME}`, prefix)).toBe(true);
  });

  it("REFUSE the path of another scope — it is the attack, and it is destructive", () => {
    expect(podeApagar(`platform/${NAME}`, prefix)).toBe(false);
    expect(podeApagar(`33333333-3333-4333-8333-333333333333/${NAME}`, prefix)).toBe(false);

    expect(podeApagar(`${prefix}${NAME}`, PREFIXO_DA_INSTALACAO)).toBe(false);
  });

  it("REFUSES directory traversal and prefix that is just the beginning of the text", () => {
    expect(podeApagar(`${prefix}../platform/${NAME}`, prefix)).toBe(false);
    expect(podeApagar(`platform/../${prefix}${NAME}`, PREFIXO_DA_INSTALACAO)).toBe(false);


    expect(caminhoBateComPrefixo(`platform-outro/${NAME}`, PREFIXO_DA_INSTALACAO)).toBe(false);
    expect(caminhoBateComPrefixo(`platform/${NAME}`, "platform")).toBe(false);
  });

  it("REFUSE out-of-form name — extension, subfolder and invented uuid", () => {
    expect(podeApagar(`platform/x.png`, PREFIXO_DA_INSTALACAO)).toBe(false);
    expect(podeApagar(`platform/${NAME.replace(".png", ".svg")}`, PREFIXO_DA_INSTALACAO)).toBe(
      false,
    );
    expect(podeApagar(`platform/sub/${NAME}`, PREFIXO_DA_INSTALACAO)).toBe(false);
    expect(podeApagar(`platform/${NAME}.png`, PREFIXO_DA_INSTALACAO)).toBe(false);
  });

  it("empty or missing path is NOT erasable (there is nothing to erase)", () => {
    expect(podeApagar(null, PREFIXO_DA_INSTALACAO)).toBe(false);
    expect(podeApagar(undefined, PREFIXO_DA_INSTALACAO)).toBe(false);
    expect(podeApagar("   ", PREFIXO_DA_INSTALACAO)).toBe(false);
  });

  it("the path that the GERA route passes through the assertion itself (vacuity guard)", () => {


    for (const prefixTested of [PREFIXO_DA_INSTALACAO, prefix]) {
      for (const ext of ["png", "jpg"] as const) {
        const generated = caminhoNovoDoLogo(prefixTested, ext);
        expect(podeApagar(generated, prefixTested), generated).toBe(true);
        expect(FORMA_DO_NOME_DO_LOGO.test(generated.slice(prefixTested.length)), generated).toBe(true);
      }
    }
  });
});

describe("urlPublicaDoLogo / logoDaCamada — what the layer shows", () => {
  it("assembles the public URL of the bucket, normalizing the remaining bar", () => {
    const expected = `https://p.supabase.co/storage/v1/object/public/${BUCKET_DE_LOGOS}/platform/${NAME}`;
    expect(urlPublicaDoLogo(`platform/${NAME}`, "https://p.supabase.co")).toBe(expected);


    expect(urlPublicaDoLogo(`platform/${NAME}`, "https://p.supabase.co/")).toBe(expected);
  });

  it("the uploaded FILE beats the pasted URL, within the same layer", () => {
    expect(logoDaCamada(`platform/${NAME}`, "https://cdn/antigo.png", "https://p.co")).toBe(
      `https://p.co/storage/v1/object/public/${BUCKET_DE_LOGOS}/platform/${NAME}`,
    );
  });

  it("without a file, the pasted URL is still valid — it is the rollback network", () => {
    expect(logoDaCamada(null, "https://cdn/antigo.png", "https://p.co")).toBe(
      "https://cdn/antigo.png",
    );
    expect(logoDaCamada("   ", "https://cdn/antigo.png", "https://p.co")).toBe(
      "https://cdn/antigo.png",
    );
  });

  it("without a Storage base, the path does NOT become a relative URL — it goes down to the bottom layer", () => {


    expect(logoDaCamada(`platform/${NAME}`, null, "")).toBeNull();
    expect(logoDaCamada(`platform/${NAME}`, "https://cdn/antigo.png", "")).toBe(
      "https://cdn/antigo.png",
    );
  });

  it("nothing configured is `null`, not empty string", () => {
    expect(logoDaCamada(null, null, "https://p.co")).toBeNull();
    expect(logoDaCamada(undefined, "  ", "https://p.co")).toBeNull();
  });
});

describe("the numbers that the code and the bank share", () => {
  it("the size ceiling is the same as the bucket's `file_size_limit`", () => {
    expect(TAMANHO_MAXIMO_DO_LOGO).toBe(524288);
  });

  it("the bucket does not carry the product brand in the name", () => {
    expect(BUCKET_DE_LOGOS).not.toMatch(/deskcomm/i);
  });
});
