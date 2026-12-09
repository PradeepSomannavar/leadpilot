import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ subject: string; html: string; text: string }>);
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/email/roteador", () => ({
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
  createAdminClient: () => ({
    from: () => ({ update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import { COUNTRY_PROFILES, countryProfile, type CountryProfile } from "@/lib/legal/perfil-do-pais";
import { triggerSlaAlarm, type AlarmThreshold } from "@/lib/lgpd/sla-alarm";
import type { LgpdRequest } from "@/lib/lgpd/types";

const BRAND = {
  nome: "Silva & Filhos",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
} as const;

const SULISTAO: CountryProfile = {
  ...countryProfile("PT"),
  codigo: "SL",
  nome: "Sulistão",
  idioma: "es",
};


const XISTAO: CountryProfile = { ...countryProfile("PT"), codigo: "XI", nome: "Xistão", lei: null };

beforeEach(() => {
  sent.length = 0;
  vi.useFakeTimers();
  COUNTRY_PROFILES.SL = SULISTAO;
});
afterEach(() => {
  vi.useRealTimers();
  delete COUNTRY_PROFILES.SL;
});


const RECEIVED_AGO_MORE_OF_ONE_MONTH = "2026-08-20T12:00:00.000Z";
const RECEIVED_AGO_LESS_OF_ONE_MONTH = "2026-09-20T12:00:00.000Z";
const NOW = "2026-10-05T12:00:00.000Z";

async function alarme(options: {
  country: string | null;
  recebido?: string;
  agora?: string;
  tipo?: string;
  threshold?: AlarmThreshold;
  nome?: string;
}) {
  vi.setSystemTime(new Date(options.agora ?? NOW));
  sent.length = 0;
  await triggerSlaAlarm({
    request: {
      id: "22222222-2222-4222-8222-222222222222",
      organization_id: "org-1",
      request_type: options.tipo ?? "data_request",
      status: "pending",
      attempts: 0,
      received_at: options.recebido ?? RECEIVED_AGO_LESS_OF_ONE_MONTH,
      due_at: "2026-10-01",
      request_payload: {},
    } as unknown as LgpdRequest,
    threshold: options.threshold ?? "data_request_d5",
    organizationDpoEmail: "dpo@x.test",
    organizationName: options.nome ?? "Empresa <B>",
    marca: BRAND,
    country: options.country,
  });
  return sent[0]!;
}

describe("item 1 — the footer after the legal month has expired", () => {
  const WON = "The GDPR Art. 12(3) deadline (one month) has passed.";
  const STILL_AGO_SLACK = "System internal deadline, shorter than the legal deadline (GDPR: one month, Art. 12(3)).";

  it("after the month, the footer says that the deadline in art. 12th, no. 3 won", async () => {
    const { html, text, subject } = await alarme({
      country: "PT",
      recebido: RECEIVED_AGO_MORE_OF_ONE_MONTH,
    });

    expect(html).toContain(WON);
    expect(text).toContain(WON);
    expect(`${subject}\n${html}\n${text}`).not.toContain("mais curto que o prazo legal");
  });

  it("BEFORE the month the footer remains as it was, word for word", async () => {
    const { html, text } = await alarme({ country: "PT", recebido: RECEIVED_AGO_LESS_OF_ONE_MONTH });

    expect(html).toContain(STILL_AGO_SLACK);
    expect(text).toContain(STILL_AGO_SLACK);
    expect(`${html}\n${text}`).not.toContain("venceu");
  });

  it("the month is CALENDAR: 01/31 expires at the end of February, not 03/03", async () => {
    const received = "2026-01-31T12:00:00.000Z";

    const before = await alarme({ country: "PT", recebido: received, agora: "2026-02-28T11:00:00.000Z" });
    expect(before.text).toContain(STILL_AGO_SLACK);


    const inLastDay = await alarme({ country: "PT", recebido: received, agora: "2026-02-28T13:00:00.000Z" });
    expect(inLastDay.text).toContain(STILL_AGO_SLACK);

    const after = await alarme({ country: "PT", recebido: received, agora: "2026-03-01T00:00:00.000Z" });
    expect(after.text).toContain(WON);
  });

  it("the legal month is valid until the END of the corresponding day, not until the time of receipt", async () => {
    const received = "2026-08-20T12:00:00.000Z";

    const inLastDay = await alarme({ country: "PT", recebido: received, agora: "2026-09-20T23:30:00.000Z" });
    expect(inLastDay.text).toContain(STILL_AGO_SLACK);

    const dayNext = await alarme({ country: "PT", recebido: received, agora: "2026-09-21T00:00:00.000Z" });
    expect(dayNext.text).toContain(WON);
  });

  it("country without revised law does not declare expiration of any law", async () => {
    COUNTRY_PROFILES.XI = XISTAO;
    try {
      const { text } = await alarme({ country: "XI", recebido: RECEIVED_AGO_MORE_OF_ONE_MONTH });

      expect(text).toContain("System internal deadline, shorter than the legal deadline.");
      expect(text).not.toMatch(/RGPD|LGPD|venceu/);
    } finally {
      delete COUNTRY_PROFILES.XI;
    }
  });

  it("the deletion of the store continues with the internal deadline, without a legal deadline", async () => {
    const { text } = await alarme({
      country: "PT",
      recebido: RECEIVED_AGO_MORE_OF_ONE_MONTH,
      tipo: "store_redact",
    });

    expect(text).toContain("System internal deadline.");
    expect(text).not.toMatch(/RGPD|venceu/);
  });
});

describe("item 2 — the alarm is by recipient's LANGUAGE, not by country", () => {
  it("all recipient emails use English", async () => {
    const { html, text } = await alarme({ country: "PT" });

    expect(html).toContain('<html lang="en">');
    expect(text).toContain("Go to:");
  });

  it("a country profile does not switch system email copy out of English", async () => {
    const { html, text, subject } = await alarme({ country: "SL" });

    expect(html).toContain('<html lang="en">');
    expect(text).toContain("Go to:");
    expect(text).toContain("[Data subject request]");
    expect(subject).toContain("Request 22222222 close to the deadline");
    expect(text).toContain("Request #22222222 from Empresa <B> reached the D+5 (data access) threshold.");
    expect(html).toContain("View request in the dashboard");
    expect(html).toContain("Hello,");
    expect(html).toContain("Current status:");

    expect(text).toContain("GDPR");

    expect(`${subject}\n${html}\n${text}`).not.toContain("mais curto que o prazo legal");
    expect(text).not.toContain("Acceda:");
  });

  it("Brazil uses the same English system copy", async () => {
    const { html, text } = await alarme({ country: "BR" });

    expect(html).toContain('<html lang="en">');
    expect(text).toContain("Go to:");
    expect(text).toContain("[LGPD]");
  });

  it("country without revised law and that does not speak Portuguese: language yes, law no", async () => {
    COUNTRY_PROFILES.XT = { ...XISTAO, codigo: "XT", idioma: "es" };
    try {
      const { html, text } = await alarme({ country: "XT" });

      expect(html).toContain('<html lang="en">');
      expect(text).toContain("System internal deadline, shorter than the legal deadline.");
      expect(text).not.toMatch(/RGPD|LGPD/);
    } finally {
      delete COUNTRY_PROFILES.XT;
    }
  });
});

describe("the name of the organization arrives verbatim, with `$` and curly braces", () => {
  const html = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  for (const name of ["Ca$$h Store", "Loja $& Cia", "A$'B", "{limiar} Ltda"]) {
    it(`BR: "${name}" is the same in text and HTML`, async () => {
      const email = await alarme({ country: "BR", nome: name });
      expect(email.text).toContain(`The LGPD request #22222222 from ${name} reached the threshold D+5 (data access).`);
      expect(email.html).toContain(
        `The LGPD request <strong>#22222222</strong> from <strong>${html(name)}</strong> reached the threshold <strong>D+5 (data access)</strong>.`,
      );
    });
  }
});
