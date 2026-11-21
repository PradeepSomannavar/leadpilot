import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const enviados = vi.hoisted(() => [] as Array<{ subject: string; html: string; text: string }>);
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async (e: { subject: string; html: string; text: string }) => {
    enviados.push(e);
    return { ok: true, id: "m1" };
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import { PERFIS_DO_PAIS, perfilDoPais, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";
import { triggerSlaAlarm, type AlarmThreshold } from "@/lib/lgpd/sla-alarm";
import type { LgpdRequest } from "@/lib/lgpd/types";

const MARCA = {
  nome: "Silva & Filhos",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
} as const;

const SULISTAO: PerfilDoPais = {
  ...perfilDoPais("PT"),
  codigo: "SL",
  nome: "Sulistão",
  idioma: "es",
};

/** País SINTÉTICO sem lei revisada (mesmo perfil do irmão `lgpd-texto-segue-o-pais`). */
const XISTAO: PerfilDoPais = { ...perfilDoPais("PT"), codigo: "XI", nome: "Xistão", lei: null };

beforeEach(() => {
  enviados.length = 0;
  vi.useFakeTimers();
  PERFIS_DO_PAIS.SL = SULISTAO;
});
afterEach(() => {
  vi.useRealTimers();
  delete PERFIS_DO_PAIS.SL;
});

/** O pedido de 40 dias da issue: recebido em 20/08, alarmado em 05/10. */
const RECEBIDO_HA_MAIS_DE_UM_MES = "2026-08-20T12:00:00.000Z";
const RECEBIDO_HA_MENOS_DE_UM_MES = "2026-09-20T12:00:00.000Z";
const AGORA = "2026-10-05T12:00:00.000Z";

async function alarme(opcoes: {
  country: string | null;
  recebido?: string;
  agora?: string;
  tipo?: string;
  threshold?: AlarmThreshold;
  nome?: string;
}) {
  vi.setSystemTime(new Date(opcoes.agora ?? AGORA));
  enviados.length = 0;
  await triggerSlaAlarm({
    request: {
      id: "22222222-2222-4222-8222-222222222222",
      organization_id: "org-1",
      request_type: opcoes.tipo ?? "data_request",
      status: "pending",
      attempts: 0,
      received_at: opcoes.recebido ?? RECEBIDO_HA_MENOS_DE_UM_MES,
      due_at: "2026-10-01",
      request_payload: {},
    } as unknown as LgpdRequest,
    threshold: opcoes.threshold ?? "data_request_d5",
    organizationDpoEmail: "dpo@x.test",
    organizationName: opcoes.nome ?? "Empresa <B>",
    marca: MARCA,
    country: opcoes.country,
  });
  return enviados[0]!;
}

describe("item 1 — o rodapé depois do mês legal vencido", () => {
  const VENCEU = "The GDPR Art. 12(3) deadline (one month) has passed.";
  const AINDA_HA_FOLGA = "System internal deadline, shorter than the legal deadline (GDPR: one month, Art. 12(3)).";

  it("passado o mês, o rodapé diz que o prazo do art. 12.º, n.º 3 venceu", async () => {
    const { html, text, subject } = await alarme({
      country: "PT",
      recebido: RECEBIDO_HA_MAIS_DE_UM_MES,
    });

    expect(html).toContain(VENCEU);
    expect(text).toContain(VENCEU);
    expect(`${subject}\n${html}\n${text}`).not.toContain("mais curto que o prazo legal");
  });

  it("ANTES do mês o rodapé continua como era, palavra por palavra", async () => {
    const { html, text } = await alarme({ country: "PT", recebido: RECEBIDO_HA_MENOS_DE_UM_MES });

    expect(html).toContain(AINDA_HA_FOLGA);
    expect(text).toContain(AINDA_HA_FOLGA);
    expect(`${html}\n${text}`).not.toContain("venceu");
  });

  it("o mês é de CALENDÁRIO: 31/01 vence no fim de fevereiro, não em 03/03", async () => {
    const recebido = "2026-01-31T12:00:00.000Z";

    const antes = await alarme({ country: "PT", recebido, agora: "2026-02-28T11:00:00.000Z" });
    expect(antes.text).toContain(AINDA_HA_FOLGA);

    // O último dia legal ainda NÃO venceu às 13h: vale até o fim do dia.
    const noUltimoDia = await alarme({ country: "PT", recebido, agora: "2026-02-28T13:00:00.000Z" });
    expect(noUltimoDia.text).toContain(AINDA_HA_FOLGA);

    const depois = await alarme({ country: "PT", recebido, agora: "2026-03-01T00:00:00.000Z" });
    expect(depois.text).toContain(VENCEU);
  });

  it("o mês legal vale até o FIM do dia correspondente, não até a hora do recebimento", async () => {
    const recebido = "2026-08-20T12:00:00.000Z";

    const noUltimoDia = await alarme({ country: "PT", recebido, agora: "2026-09-20T23:30:00.000Z" });
    expect(noUltimoDia.text).toContain(AINDA_HA_FOLGA);

    const diaSeguinte = await alarme({ country: "PT", recebido, agora: "2026-09-21T00:00:00.000Z" });
    expect(diaSeguinte.text).toContain(VENCEU);
  });

  it("país sem lei revisada não afirma vencimento de lei nenhuma", async () => {
    PERFIS_DO_PAIS.XI = XISTAO;
    try {
      const { text } = await alarme({ country: "XI", recebido: RECEBIDO_HA_MAIS_DE_UM_MES });

      expect(text).toContain("System internal deadline, shorter than the legal deadline.");
      expect(text).not.toMatch(/RGPD|LGPD|venceu/);
    } finally {
      delete PERFIS_DO_PAIS.XI;
    }
  });

  it("o apagamento da loja continua com o prazo interno, sem prazo legal", async () => {
    const { text } = await alarme({
      country: "PT",
      recebido: RECEBIDO_HA_MAIS_DE_UM_MES,
      tipo: "store_redact",
    });

    expect(text).toContain("System internal deadline.");
    expect(text).not.toMatch(/RGPD|venceu/);
  });
});

describe("item 2 — o alarme é por IDIOMA do destinatário, não por país", () => {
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
    // A LEI não é do idioma: continua vindo do país (aqui, o RGPD de Portugal).
    expect(text).toContain("GDPR");
    // No translated locale leaks into system-generated copy.
    expect(`${subject}\n${html}\n${text}`).not.toContain("mais curto que o prazo legal");
    expect(text).not.toContain("Acceda:");
  });

  it("Brazil uses the same English system copy", async () => {
    const { html, text } = await alarme({ country: "BR" });

    expect(html).toContain('<html lang="en">');
    expect(text).toContain("Go to:");
    expect(text).toContain("[LGPD]");
  });

  it("país sem lei revisada e que não fala português: idioma sim, lei não", async () => {
    PERFIS_DO_PAIS.XT = { ...XISTAO, codigo: "XT", idioma: "es" };
    try {
      const { html, text } = await alarme({ country: "XT" });

      expect(html).toContain('<html lang="en">');
      expect(text).toContain("System internal deadline, shorter than the legal deadline.");
      expect(text).not.toMatch(/RGPD|LGPD/);
    } finally {
      delete PERFIS_DO_PAIS.XT;
    }
  });
});

describe("o nome da organização chega verbatim, com `$` e chaves", () => {
  const html = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  for (const nome of ["Ca$$h Store", "Loja $& Cia", "A$'B", "{limiar} Ltda"]) {
    it(`BR: "${nome}" sai igual no texto e no HTML`, async () => {
      const email = await alarme({ country: "BR", nome });
      expect(email.text).toContain(`The LGPD request #22222222 from ${nome} reached the threshold D+5 (data access).`);
      expect(email.html).toContain(
        `The LGPD request <strong>#22222222</strong> from <strong>${html(nome)}</strong> reached the threshold <strong>D+5 (data access)</strong>.`,
      );
    });
  }
});
