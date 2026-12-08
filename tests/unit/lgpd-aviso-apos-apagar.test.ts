import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OutputBranding } from "@/lib/branding/saida";
import type { CountryProfile } from "@/lib/legal/perfil-do-pais";

const sent = vi.hoisted(
  () => [] as Array<{ to: string; subject: string; html: string; text: string; tags?: unknown }>,
);
const router = vi.hoisted(() => ({ resposta: { ok: true, id: "m1" } as Record<string, unknown> }));
const brandMock = vi.hoisted(() => ({ nome: "Silva & Filhos" }) as { nome: string });

vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async (e: (typeof sent)[number]) => {
    sent.push(e);
    return router.resposta;
  }),
}));
vi.mock("@/lib/branding/saida", async (orig) => ({
  ...(await orig<typeof import("@/lib/branding/saida")>()),
  outputBranding: vi.fn(async (): Promise<OutputBranding> => brandMock as unknown as OutputBranding),
}));
vi.mock("@/lib/legal/perfil-do-pais", async (orig) => {
  const real = await orig<typeof import("@/lib/legal/perfil-do-pais")>();
  return { ...real, organizationProfile: vi.fn(async (): Promise<CountryProfile> => real.countryProfile("PT")) };
});
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { logger } from "@/lib/logger";
import { notifyDataSubjectAfterErasure } from "@/lib/lgpd/aviso-apos-apagar";

const ORG = "0657aaaa-0000-4000-8000-000000000001";
const ORDER = "0657bbbb-0000-4000-8000-000000000001";
const RECEIVED = new Date("2026-09-10T12:00:00Z");


const admin = {} as never;

function order(emailTitular: string | null): Parameters<typeof notifyDataSubjectAfterErasure>[1] {
  return { organizationId: ORG, requestId: ORDER, emailTitular, recebidoEm: RECEIVED };
}

beforeEach(() => {
  sent.length = 0;
  router.resposta = { ok: true, id: "m1" };
  vi.mocked(logger.warn).mockClear();
});

describe("the erasure notice (art. 12(3) GDPR)", () => {
  it("with email, send the DELETION notice by transport from the house", async () => {
    const r = await notifyDataSubjectAfterErasure(admin, order("titular@exemplo.test"));

    expect(r).toEqual({ enviado: true, motivo: null, mensagemId: "m1" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("titular@exemplo.test");
    expect(sent[0]!.subject).toContain("Your personal data request was fulfilled #");


    expect(sent[0]!.html).toContain("Direito exercido: RGPD art. 15.º");
    expect(sent[0]!.tags).toContainEqual({ name: "kind", value: "lgpd_art12_apagamento" });
    expect(sent[0]!.tags).toContainEqual({ name: "request_short", value: "0657bbbb" });
  });

  it("without email DOES NOT send anything — and says why, without exception", async () => {
    const r = await notifyDataSubjectAfterErasure(admin, order(null));
    expect(r).toEqual({ enviado: false, motivo: "titular_sem_email", mensagemId: null });
    expect(sent).toHaveLength(0);
    expect(vi.mocked(logger.warn)).not.toHaveBeenCalled();
  });

  it("offline shipping DOES NOT drop the order, and does not throw the address in the log", async () => {
    router.resposta = { ok: false, error: "http_500" };

    const r = await notifyDataSubjectAfterErasure(admin, order("titular@exemplo.test"));



    expect(r.enviado).toBe(false);
    expect(r.motivo).toBe("falha_no_envio");
    expect(vi.mocked(logger.warn)).toHaveBeenCalledTimes(1);
    const record = JSON.stringify(vi.mocked(logger.warn).mock.calls[0]);
    expect(record, "o log do titular vazou o endereço dele").not.toContain("titular@exemplo.test");
    expect(record).toContain("0657bbbb");
  });

  it("installation without transport says `email_nao_configurado` — the owner resolves this, not the network", async () => {
    router.resposta = { ok: false, error: "not_configured" };

    const r = await notifyDataSubjectAfterErasure(admin, order("titular@exemplo.test"));



    expect(r).toEqual({ enviado: false, motivo: "email_nao_configurado", mensagemId: null });
  });

  it("the deadline stated in the notice is the RECEIPT of the request", async () => {
    await notifyDataSubjectAfterErasure(admin, order("titular@exemplo.test"));
    expect(sent[0]!.text).toContain("10/10/2026");
  });
});

describe("the order in the worker: read the address BEFORE deleting, warn AFTER", () => {
  const source = readFileSync(
    join(process.cwd(), "workers", "lgpd-redact-worker.ts"),
    "utf8",
  );
  const reading = source.indexOf('from("contacts")');
  const cascata = source.indexOf("cascadeRedactContact({");
    const notice = source.indexOf("notifyDataSubjectAfterErasure(admin,");

  it("the worker reads the contact's email before calling the cascade", () => {
    expect(reading, "o worker não lê mais o e-mail do contato").toBeGreaterThan(-1);
    expect(reading, "a leitura do e-mail saiu de antes da cascata").toBeLessThan(cascata);
  });

  it("and the warning comes out AFTER the waterfall — never before deletion", () => {
    expect(notice, "o worker não chama mais o aviso do art. 12.º").toBeGreaterThan(-1);
    expect(notice, "o aviso foi para antes da cascata — o titular seria avisado sem apagar").toBeGreaterThan(
      cascata,
    );
  });

  it("the result of the warning goes into the request result, not a lost log", () => {
    expect(source).toContain('const art12Notice = aviso ? (aviso.enviado ? "sent" : aviso.motivo) : null;');
  });

  it("the worker asks the COUNTRY before deciding to send — and this is where the guard lives", () => {
    expect(source).toContain("const avisaTitular = deletionOutsideBrazil(req.request_type, perfil.codigo);");
  });
});
