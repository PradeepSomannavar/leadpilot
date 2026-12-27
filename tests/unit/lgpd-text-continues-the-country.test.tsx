import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ subject: string; html: string; text: string }>);
const database = vi.hoisted(() => ({ org: {} as Record<string, unknown> }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/email/router", () => ({
  sendEmail: vi.fn(async (e: { subject: string; html: string; text: string }) => {
    sent.push(e);
    return { ok: true, id: "m1" };
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = (table: string): unknown => {
      const q: unknown = new Proxy(
        {},
        {
          get(_, prop) {
            if (prop === "then")
              return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
                Promise.resolve({
                  data: table === "organizations" ? [database.org] : [],
                  error: null,
                  count: 0,
                }).then(ok, error);
            if (prop === "maybeSingle" || prop === "single")
              return async () => ({ data: table === "organizations" ? database.org : null, error: null });
            return () => q;
          },
        },
      );
      return q;
    };
    return { from: query, rpc: async () => ({ data: null, error: null }) };
  },
}));

import { COUNTRY_PROFILES, countryProfile, type CountryProfile } from "@/lib/legal/country-profile";
import { sendExportEmail } from "@/lib/lgpd/email-delivery";
import { collectExportData, type ExportPayload } from "@/lib/lgpd/export-collector";
import { LgpdExportPdf } from "@/lib/lgpd/pdf-renderer";
import { triggerSlaAlarm, type AlarmThreshold } from "@/lib/lgpd/sla-alarm";
import type { LgpdRequest } from "@/lib/lgpd/types";

const FIXTURES = join(__dirname, "..", "fixtures", "lgpd-brasil-before-doc88");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

const BRAND = {
  nome: "Silva & Filhos",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
} as const;


const XISTAO: CountryProfile = { ...countryProfile("PT"), codigo: "XI", nome: "Xistão", lei: null };

beforeEach(() => {
  sent.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-05T12:00:00.000Z"));
  COUNTRY_PROFILES.XI = XISTAO;
});
afterEach(() => {
  vi.useRealTimers();
  delete COUNTRY_PROFILES.XI;
});

async function emailTo(perfil: CountryProfile, timezoneLocal?: string) {
  await sendExportEmail({
    to: "titular@x.test",
    requestId: "3f2a9c10-0000-4000-8000-000000000001",
    signedUrl: "https://storage.test/report.pdf?token=abc",
    signedUrlDados: "https://storage.test/data.json?token=abc",
    expiresAt: new Date("2026-10-08T12:00:00.000Z"),
    marca: BRAND,
    perfil,
    fuso: timezoneLocal,
  });
  return sent[0]!;
}

const ALARMES: ReadonlyArray<readonly [AlarmThreshold, string]> = [
  ["data_request_d5", "2026-10-01"],
  ["redact_d10", "2026-10-20"],
];

async function alarmesTo(country: string | null, type?: string) {
  const output = [];
  for (const [threshold, due] of ALARMES) {
    sent.length = 0;
    await triggerSlaAlarm({
      request: {
        id: "22222222-2222-4222-8222-222222222222",
        organization_id: "org-1",
        request_type: type ?? (threshold === "data_request_d5" ? "data_request" : "redact"),
        status: "pending",
        attempts: 0,
        received_at: "2026-09-20T12:00:00.000Z",
        due_at: due,
        request_payload: {},
      } as unknown as LgpdRequest,
      threshold,
      organizationDpoEmail: "dpo@x.test",
      organizationName: "Empresa <B>",
      marca: BRAND,
      country,
    });
    output.push(sent[0]!);
  }
  return output;
}

async function dataJson(country: string | null, timezone: string, countryLocal?: string | null) {
  database.org = {
    legal_name: "Bem Viver LTDA",
    display_name: "Bem Viver",
    dpo_email: "dpo@bv.test",
    country,
    timezone,
  };
  const order = {
    organizationId: "org-1",
    requestId: "r1",
    externalCustomerId: null,
    ...(countryLocal === undefined ? {} : { pais: countryLocal }),
  };
  const empty = await collectExportData({ ...order, contactId: null });
  const full = await collectExportData({ ...order, contactId: "c1" });
  return { vazio: empty, cheio: full };
}

const howRecorded = (p: ExportPayload) => JSON.stringify({ ...p, generated_at: "X" }, null, 2);


const withoutKeysDoDoc110 = ({ messages_completas: m, secoes_no_limite: s, ...rest }: ExportPayload) =>
  rest as ExportPayload;

function texts(inValue: ReactNode): string[] {
  if (inValue === null || inValue === undefined || typeof inValue === "boolean") return [];
  if (typeof inValue === "string") return [inValue];
  if (typeof inValue === "number") return [String(inValue)];
  if (Array.isArray(inValue)) return inValue.flatMap(texts);
  const el = inValue as ReactElement<{ children?: ReactNode }>;
  if (el.props && "children" in el.props) return texts(el.props.children);
  return [];
}

function pdfOf(
  base: ExportPayload,
  extra: { contato?: Record<string, unknown>; unsignedWarning?: boolean } = {},
): string[] {
  return texts(
    LgpdExportPdf({
      unsignedWarning: extra.unsignedWarning,
      data: {
        ...base,
        generated_at: "2026-10-05T12:34:56.000Z",
        contact: {
          id: "c1",
          full_name: "Ana",
          email: "ana@x.test",
          phone_number: "+5511999998888",
          cpf: "52998224725",


          custom_fields: { cpf: "52998224725" },
          source: "whatsapp",
          created_at: "2026-01-02T03:04:05.000Z",
          is_anonymized: false,
          ...extra.contato,
        } as never,
        consents: [{ scope: "marketing", granted: true, granted_at: "2026-02-03T04:05:06.000Z" } as never],
      },
    }),
  );
}

describe("email to owner", () => {
  it("Brazil: the one before doc 88, byte by byte, plus the data file link (doc 103, A)", async () => {
    expect(JSON.stringify(await emailTo(countryProfile("BR")), null, 2)).toBe(fixture("email.json"));
  });

  it("Portugal: English email cites the GDPR as the exercised right, without LGPD", async () => {
    const { subject, html, text } = await emailTo(countryProfile("PT"), "Europe/Lisbon");
    const everything = `${subject}\n${html}\n${text}`;
    expect(everything).not.toMatch(/LGPD|13\.709/);
    expect(html).toContain('<html lang="en">');
    expect(subject).toBe("Request for access to your personal data #3f2a9c10");
    expect(html).toContain("Download report");
    for (const body of [html, text])
      expect(body).toContain(
        "Right exercised: access to personal data, RGPD art. 15.º (Regulation (EU) 2016/679).",
      );
  });

  it("Portugal: the term of the link appears in the organization's zone, with the name of the zone", async () => {


    const { text } = await emailTo(countryProfile("PT"), "Europe/Lisbon");
    const row = text.split("\n").find((l) => l.startsWith("The link expires in"))!;
    expect(row).toContain("13:00:00");
    expect(row).not.toContain("09:00:00");
    expect(row).toMatch(/GMT\+1|WEST/);
  });

  it("country without revised law: no law cited, not even the Brazilian one", async () => {
    const { subject, html, text } = await emailTo(XISTAO, "Europe/Lisbon");
    const everything = `${subject}\n${html}\n${text}`;
    expect(everything).not.toMatch(/LGPD|13\.709|RGPD|GDPR|Direito exercido|Right exercised/);
  });
});

describe("alarm to supervisor", () => {
  it("Brazil: equal, byte for byte, at both thresholds", async () => {
    expect(JSON.stringify(await alarmesTo(null), null, 2)).toBe(fixture("alarmes.json"));

    expect(JSON.stringify(await alarmesTo("BR"), null, 2)).toBe(fixture("alarmes.json"));
  });

  it("Portugal: without LGPD; deadline declared internal and shorter than that of the GDPR", async () => {
    for (const { subject, html, text } of await alarmesTo("PT")) {
      expect(`${subject}\n${html}\n${text}`).not.toMatch(/LGPD|13\.709|Base legal|Legal basis/);
      expect(subject).toMatch(/^\[Data subject request\]/);
      for (const body of [html, text])
        expect(body).toContain(
          "System internal deadline, shorter than the legal deadline (GDPR: one month, Art. 12(3)).",
        );
    }
  });

  it("Brazil: store deletion is the same, byte for byte, as before", async () => {
    expect(JSON.stringify(await alarmesTo(null, "store_redact"), null, 2)).toBe(
      fixture("alarmes-store-redact.json"),
    );
  });

  it("Portugal: the deletion of the store is not requested by the owner nor does it exceed the GDPR deadline", async () => {


    for (const { subject, html, text } of await alarmesTo("PT", "store_redact")) {
      const everything = `${subject}\n${html}\n${text}`;
      expect(subject).toMatch(/^\[Store erasure\]/);
      expect(everything).not.toMatch(/Pedido de titular|Data subject request|RGPD|GDPR|LGPD|13\.709/);
      expect(text).toContain("System internal deadline.");
    }
  });

  it("country without revised law: deadline is internal and no law is affirmed", async () => {
    for (const { subject, html, text } of await alarmesTo("XI")) {
      const everything = `${subject}\n${html}\n${text}`;
      expect(everything).not.toMatch(/LGPD|13\.709|RGPD|GDPR/);
      expect(text).toContain("System internal deadline, shorter than the legal deadline.");
    }
  });
});

describe("data.json and access PDF", () => {
  it("Brazil: data.json is the same as before, without `lei_rotulo` or `fuso` — apart from the two keys from doc 110", async () => {
    const { vazio: empty, cheio: full } = await dataJson(null, "America/Sao_Paulo");
    expect(howRecorded(empty)).toBe(fixture("empty-date.json"));
    expect(howRecorded(withoutKeysDoDoc110(full))).toBe(fixture("date-full.json"));

    expect(full.messages_completas).toEqual([]);
    expect(full.secoes_no_limite).toEqual([]);
    const gravadas = Object.keys(JSON.parse(fixture("date-full.json")));
    expect(Object.keys(JSON.parse(howRecorded(full))).filter((k) => !gravadas.includes(k))).toEqual([
      "messages_completas",
      "secoes_no_limite",
    ]);
    for (const p of [empty, full]) {
      expect(Object.keys(p)).not.toContain("lei_rotulo");
      expect(Object.keys(p)).not.toContain("fuso");
    }
  });

  it("Portugal: data.json takes the organization's label and time zone", async () => {
    const { vazio: empty, cheio: full } = await dataJson("PT", "Europe/Lisbon");
    for (const p of [empty, full]) {
      expect(p.lei_citada).toBe("RGPD art. 15.º (Regulation (EU) 2016/679)");
      expect(p.lei_rotulo).toBe("Direito exercido");
      expect(p.fuso).toBe("Europe/Lisbon");
    }
  });

  it("Brazil: the PDF text is as before, with the label \"Right exercised\" (#2344)", async () => {


    const { cheio: full } = await dataJson(null, "America/Sao_Paulo");
    expect(pdfOf(full).join("\u0001")).toBe(fixture("pdf-text.txt"));
  });

  it("Brazil: CPF informed in the conversation is masked (#2341) and the signature notice appears as before", async () => {
    const { cheio: full } = await dataJson(null, "America/Sao_Paulo");
    const pdf = pdfOf(full, { contato: { cpf_informado_na_conversa: true }, unsignedWarning: true });
    expect(pdf.join("\u0001")).toBe(fixture("pdf-text-cpf-of-the-conversation-and-notice.txt"));
  });

  it("Portugal: the CPF that came from the conversation is called CPF, not NIF", async () => {

    const { cheio: full } = await dataJson("PT", "Europe/Lisbon");
    const pdf = pdfOf(full, { contato: { cpf_informado_na_conversa: true } });
    const i = pdf.indexOf("Provided in the conversation (***.***.*47-25)");
    expect(pdf.slice(i - 2, i)).toEqual(["CPF", ":"]);

    const stored = pdfOf(full, { contato: { cpf_present: true } });
    const j = stored.indexOf("Stored (encrypted)");
    expect(stored.slice(j - 2, j)).toEqual(["NIF", ":"]);
  });

  it("Portugal: notice of pending signature does not name the LGPD", async () => {
    const { cheio: full } = await dataJson("PT", "Europe/Lisbon");
    const everything = pdfOf(full, { unsignedWarning: true }).join(" ");
    expect(everything).toContain("PAdES DIGITAL SIGNATURE PENDING — the signing key isn't set up.");
    expect(everything).not.toMatch(/LGPD/);
  });

  it("the country resolved by the worker applies to what was read in the collector: PDF and email have the same law", async () => {

    const { cheio: full } = await dataJson("BR", "Europe/Lisbon", "PT");
    expect(full.lei_citada).toBe("RGPD art. 15.º (Regulation (EU) 2016/679)");
    expect(full.documento_rotulo).toBe("NIF");
    const { cheio: withoutCountry } = await dataJson("BR", "America/Sao_Paulo");
    expect(howRecorded(withoutKeysDoDoc110(withoutCountry))).toBe(fixture("date-full.json"));
  });

  it("the worker reads the country once and passes the same profile to the collector and email", () => {
    const source = readFileSync(join(__dirname, "..", "..", "workers", "lgpd-export-worker.ts"), "utf8");
    expect(source.match(/organizationProfile\(/g)).toHaveLength(1);
    expect(source).toMatch(/pais:\s*perfil\.codigo/);
    expect(source).toMatch(/sendExportEmail\(\{[^}]*\bperfil,/);
  });

  it("Portugal: the PDF says \"Right exercised\" and the dates are in the Lisbon time zone", async () => {
    const { cheio: full } = await dataJson("PT", "Europe/Lisbon");
    const everything = pdfOf(full).join(" ").replace(/\s+/g, " ");
    expect(everything).toContain("Right exercised: RGPD art. 15.º (Regulation (EU) 2016/679)");
    expect(everything).not.toContain("Legal basis");

    expect(everything).toContain("13:34:56");
    expect(everything).not.toContain("09:34:56");
  });
});
