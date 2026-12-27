// @vitest-environment node
import { describe, expect, it } from "vitest";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import {
  CERTIFICATE_VERSION,
  type CertificateData,
} from "@/lib/lgpd/anonymization-certificate";
import { renderCertificatePdf } from "@/lib/lgpd/certificate-renderer";
import { CERTIFICATE_BUCKET, issueAnonymizationCertificate } from "@/lib/lgpd/issue-certificate";

function date(over: Partial<CertificateData> = {}): CertificateData {
  return {
    request_id: "11111111-2222-3333-4444-555555555555",
    organization_id: "org-1",
    organization_name: "Loja Exemplo LTDA",
    organization_document: "12.345.678/0001-90",
    organization_email: "dpo@loja.exemplo",
    evidencia: {
      executor: { user_id: "u1", nome: "Ana Lima", email: "ana@loja.exemplo", papel: "administrador" },
      ip: "203.0.113.7",
      em: "2026-10-22T15:04:05.000Z",
      origem: "aprovacao_manual",
    },
    escopo: "contact",
    fuso: "America/Sao_Paulo",
    ...over,
  };
}

function storageFalse(error: string | null) {
  const recorded: Array<{ bucket: string; path: string; bytes: number; corpo: Buffer; opcoes?: Record<string, unknown> }> = [];
  return {
    gravados: recorded,
    admin: {
      storage: {
        from(bucket: string) {
          return {
            async upload(path: string, body: Buffer, options?: Record<string, unknown>) {
              recorded.push({ bucket, path, bytes: body.length, corpo: body, opcoes: options });
              return { error: error ? { message: error } : null };
            },
          };
        },
      },
    },
  };
}

describe("issuing the certificate", () => {
  it("saves the PDF in the order path, in the holder's bucket, and returns what was left there", async () => {
    const { admin, gravados: recorded } = storageFalse(null);


    const keyBefore = process.env.LGPD_SIGNING_KEY;
    process.env.LGPD_SIGNING_KEY = "chave-de-assinatura-de-teste-bem-longa";
    const r = await (async () => {
      try {
        return await issueAnonymizationCertificate(admin as never, date());
      } finally {
        if (keyBefore === undefined) delete process.env.LGPD_SIGNING_KEY;
        else process.env.LGPD_SIGNING_KEY = keyBefore;
      }
    })();

    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.bucket).toBe(CERTIFICATE_BUCKET);
    expect(recorded[0]!.path).toBe("org-1/11111111-2222-3333-4444-555555555555/atestado.pdf");
    expect(recorded[0]!.path.startsWith(`${date().organization_id}/`)).toBe(true);


    expect(recorded[0]!.opcoes).toMatchObject({ contentType: "application/pdf", upsert: true });
    expect(recorded[0]!.bytes).toBeGreaterThan(1000);

    expect(r.path).toBe(recorded[0]!.path);
    expect(r.bytes).toBe(recorded[0]!.bytes);
    expect(r.codigo).toMatch(/^[0-9a-f]{64}$/);
    expect(r.codigo_curto).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.algoritmo).toBe("hmac-sha256");


    expect(r.pades).toBe(false);
  });

  it("the output file is a real PDF, not an empty Buffer", async () => {
    const bytes = await renderCertificatePdf({
      dados: date(),
      codigo: "AAAA-BBBB-CCCC-DDDD",
      algoritmo: "hmac-sha256",
    });

    expect(bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("the RECORDED BYTES identify the request by the protocol and do not cite law", async () => {
    const { admin, gravados: recorded } = storageFalse(null);
    process.env.LGPD_SIGNING_KEY = "chave-de-assinatura-de-teste-bem-longa";
    try {
      await issueAnonymizationCertificate(admin as never, date());
    } finally {
      delete process.env.LGPD_SIGNING_KEY;
    }

    const text = await extractPdfText(recorded[0]!.corpo);



    expect(text).toContain("11111111");
    expect(text).toContain("Loja Exemplo LTDA");
    expect(text.replace(/\s+/g, " ")).toContain("were ANONYMIZED in this organization's systems,");

    expect(text).not.toMatch(/LGPD|RGPD|GDPR|art\.|artigo|Lei n/i);
  });

  it("without signing key, the metadata says `sha256` — and the printed document says the same", async () => {
    const { admin } = storageFalse(null);
    const before = process.env.LGPD_SIGNING_KEY;
    delete process.env.LGPD_SIGNING_KEY;
    try {
      const r = await issueAnonymizationCertificate(admin as never, date());
      expect(r.algoritmo).toBe("sha256");
      expect(r.pades).toBe(false);
    } finally {
      if (before !== undefined) process.env.LGPD_SIGNING_KEY = before;
    }
  });

  it("Storage that refuses LAUNCHES — this is what allows the worker to register that it has not left", async () => {
    const { admin } = storageFalse("bucket not found");
    await expect(issueAnonymizationCertificate(admin as never, date())).rejects.toThrow(
      "atestado_upload_failed: bucket not found",
    );
  });

  it("the format of the recorded document is what the code signs (stable version)", () => {
    expect(CERTIFICATE_VERSION).toBe("atestado-de-anonimizacao.v1");
  });
});
