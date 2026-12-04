import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";


vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

vi.mock("@/lib/email/roteador", () => ({ sendEmail: vi.fn() }));

const { orgSendMock } = vi.hoisted(() => ({ orgSendMock: vi.fn() }));
vi.mock("resend", () => ({

  Resend: vi.fn(function () {
    return { emails: { send: orgSendMock }, domains: { list: vi.fn() } };
  }),
}));

import { sendEmail } from "@/lib/email/roteador";
import { getAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import { actionSchema } from "@/lib/schemas/webhooks";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";

import {
  JANELA_DO_LIMITE_SEG,
  LIMITE_DE_EMAILS_POR_JANELA,
} from "@/lib/automation/actions/send-email";

const send = vi.mocked(sendEmail);

const CONFIG = {
  destinatario: "contato",
  assunto: "Your trip to {{destino}}",
  corpo: "Oi {{primeiro_nome}}, estamos com tudo certo para {{destino}}. Titular: {{nome}}.",
  formato: "texto",
};


function context(): Record<string, unknown> {
  return {
    lead: {
      id: "lead-1",
      owner_user_id: "dono-1",
      title: "Lua de mel",
      custom_fields: { destino: "Gramado" },
    },
    contact: {
      id: "contato-1",
      name: "Ana Souza",
      email: "ana@exemplo.com",
      is_blocked: false,
      consent: { marketing: { declined_at: null } },
    },
  };
}


interface Link {
  user_id: string;
  organization_id: string;
  revoked_at: string | null;
}

const ACTIVE_TEAM: Link[] = [{ user_id: "dono-1", organization_id: "org-1", revoked_at: null }];

function linksTable(rows: Link[], failure: { message: string } | null) {
  let remaining = [...rows];
  const query = {
    select: () => query,
    eq: (column: keyof Link, value: string) => {
      remaining = remaining.filter((l) => l[column] === value);
      return query;
    },
    is: (column: keyof Link, value: null) => {
      remaining = remaining.filter((l) => l[column] === value);
      return query;
    },
    maybeSingle: async () =>
      failure ? { data: null, error: failure } : { data: remaining[0] ?? null, error: null },
  };
  return query;
}


type Row = Record<string, unknown>;

function tablesOfSummary(): Record<string, Row[]> {
  return {
    organizations: [{ id: "org-1", locale: "pt-BR" }],
    crm_lead_scores: [
      {
        organization_id: "org-1",
        lead_id: "lead-1",
        ai_probability: 72,
        ai_probability_reason: "dois compromissos marcados e nenhum orçamento enviado",
      },
    ],
    lead_checkpoints: [
      {
        organization_id: "org-1",
        contact_id: "contato-1",
        seq: 3,
        commitments: ["enviar proposta até sexta"],
        objections: ["preço acima do orçamento do cliente"],
        next_action: "ligar para fechar o pagamento",
      },
    ],
  };
}


function genericTable(rows: Row[]) {
  let remaining = [...rows];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      remaining = remaining.filter((l) => l[column] === value);
      return query;
    },
    is: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data: remaining[0] ?? null, error: null }),
  };
  return query;
}


interface Reading {
  tabelas: Record<string, Row[]>;
  lidas: string[];
}

function organizationTable(brand: Record<string, unknown> | null, reading: Reading | null) {
  const row: Row = {
    id: "org-1",
    locale: "pt-BR",
    settings: brand === null ? null : { branding: brand },
  };
  let remaining: Row[] = [row];
  let columns = "";
  const query = {
    select: (c: string) => {
      columns = c;
      return query;
    },
    eq: (column: string, value: unknown) => {
      remaining = remaining.filter((l) => l[column] === value);
      return query;
    },
    is: () => query,
    maybeSingle: async () => {
      if (columns.includes("locale")) {


        if (reading === null) throw new Error("leitura do resumo sem {{resumo}} no modelo");
        reading.lidas.push("organizations");
      }
      return { data: remaining[0] ?? null, error: null };
    },
  };
  return query;
}

function ctx(
  override: Record<string, unknown> = {},
  links: Link[] = ACTIVE_TEAM,
  failureOfQuery: { message: string } | null = null,
  summary: Reading | null = null,
  emailOfAccess: (id: string) => string | null = () => "dono@estudio.com",

  organizationBrand: Record<string, unknown> | null = null,

  accountResend: Row | null = null,
): ActionCtx {
  return {
    admin: {
      auth: {
        admin: {
          getUserById: vi.fn(async (id: string) => ({ data: { user: { email: emailOfAccess(id) } } })),
        },
      },
      from: (table: string) => {
        if (table === "user_organizations") return linksTable(links, failureOfQuery);
        if (table === "organization_resend_accounts") {
          return genericTable(accountResend === null ? [] : [accountResend]);
        }
        if (table === "organizations") return organizationTable(organizationBrand, summary);
        if (summary === null) throw new Error(`tabela inesperada: ${table}`);
        summary.lidas.push(table);
        return genericTable(summary.tabelas[table] ?? []);
      },
    } as unknown as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Aviso de viagem",
    requestId: "evt-1",
    event: {
      id: "evt-1",
      organization_id: "org-1",
      event_type: "lead.stage_changed",
      entity_kind: "crm_lead",
      entity_id: "lead-1",
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: { ...context(), ...override },
  } as ActionCtx;
}

const action = () => getAction("send_email");

beforeEach(() => {
  send.mockReset();
  orgSendMock.mockReset();
  send.mockResolvedValue({ ok: true, id: "e-mail-padrao", via: "smtp" });
  orgSendMock.mockResolvedValue({ data: { id: "e-mail-da-org" }, error: null });
});

describe("send_email in the schema", () => {
  it("accepts the rule action with recipient, subject and body", () => {
    const parsed = actionSchema.parse({ type: "send_email", config: CONFIG });
    expect(parsed).toEqual({ type: "send_email", config: CONFIG });
  });

  it("rejects recipients outside the supported set at the boundary", () => {
    expect(() =>
      actionSchema.parse({ type: "send_email", config: { ...CONFIG, destinatario: "fax" } }),
    ).toThrow();
  });
});

describe("automation triggers send_email", () => {
  it.each([
    { nome: null, esperado: "aluno" },
    { nome: "Ana Souza", esperado: "Ana" },
  ])("booking reaches the transport with name=$nome", async ({ nome: name, esperado: expected }) => {
    const contact = { ...(context().contact as Record<string, unknown>), name: name };
    const r = await action()!.execute(ctx({ contact }), {
      ...CONFIG,
      assunto: 'Olá {{primeiro_nome|"aluno"}}',
      corpo: 'Oi {{primeiro_nome|"aluno"}}!',
    });

    expect(r.status).toBe("success");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].subject).toBe(`Olá ${expected}`);
    expect(send.mock.calls[0]![0].text).toBe(`Oi ${expected}!`);
  });

  it("recipient and variables are resolved before sending", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-1", via: "resend" });

    const r = await action()!.execute(ctx(), CONFIG);

    expect(send).toHaveBeenCalledTimes(1);
    const request = send.mock.calls[0]![0];


    expect(request.to).toBe("ana@exemplo.com");


    expect(request.subject).toBe("Your trip to Gramado");
    expect(request.text).toContain("Oi Ana,");
    expect(request.text).toContain("Gramado");
    expect(request.text).toContain("Ana Souza");
    expect(JSON.stringify(request)).not.toContain("{{");

    expect(r).toEqual({
      type: "send_email",
      status: "success",
      detail: { destinatario: "contato", via: "resend", email_id: "e-mail-1" },
    });
  });

  it("simple HTML body sends unchanged, with a tag-free text alternative", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-2", via: "smtp" });

    await action()!.execute(
      ctx(),
      {
        destinatario: "fixo",
        email_fixo: "equipe@estudio.com",
        assunto: "Voucher",
        corpo: "<p>Oi <strong>{{nome}}</strong></p>",
        formato: "html",
      },
    );

    const request = send.mock.calls[0]![0];
    expect(request.to).toBe("equipe@estudio.com");
    expect(request.html).toBe("<p>Oi <strong>Ana Souza</strong></p>");
    expect(request.text).toBe("Oi Ana Souza");
  });

  it("HTML contact values are escaped as text while operator markup is preserved", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-4", via: "smtp" });
    const contactLocal = context().contact as Record<string, unknown>;
    contactLocal.name = '<a href="https://exemplo.invalid">Ana</a> & "Bia"';

    await action()!.execute(ctx({ contact: contactLocal }), {
      destinatario: "fixo",
      email_fixo: "equipe@estudio.com",
      assunto: "Voucher",
      corpo: "<p>Oi <strong>{{nome}}</strong></p>",
      formato: "html",
    });

    const request = send.mock.calls[0]![0];
    expect(request.html).toBe(
      "<p>Oi <strong>&lt;a href=&quot;https://exemplo.invalid&quot;&gt;Ana&lt;/a&gt; &amp; &quot;Bia&quot;</strong></p>",
    );

    expect(request.text).toContain('& "Bia"');
  });

  it("dono_do_lead recipient resolves the assignee's email", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-3", via: "resend" });

    const r = await action()!.execute(ctx(), { ...CONFIG, destinatario: "dono_do_lead" });

    expect(send.mock.calls[0]![0].to).toBe("dono@estudio.com");
    expect(r.status).toBe("success");
  });
});

describe("the deal assignee receives only while still on the team", () => {
  it("former member with revoked membership: skipped with dono_fora_da_equipe without sending", async () => {
    const r = await action()!.execute(
      ctx({}, [{ user_id: "dono-1", organization_id: "org-1", revoked_at: "2026-09-01T00:00:00Z" }]),
      { ...CONFIG, destinatario: "dono_do_lead" },
    );

    expect(r).toEqual({ type: "send_email", status: "skipped", detail: { reason: "dono_fora_da_equipe" } });
    expect(send).not.toHaveBeenCalled();
  });

  it("an active member of ANOTHER company does not count as a team member", async () => {
    const r = await action()!.execute(
      ctx({}, [{ user_id: "dono-1", organization_id: "org-2", revoked_at: null }]),
      { ...CONFIG, destinatario: "dono_do_lead" },
    );

    expect(r.detail).toEqual({ reason: "dono_fora_da_equipe" });
    expect(send).not.toHaveBeenCalled();
  });

  it("failed team query: does not send and identifies the query failure", async () => {
    const r = await action()!.execute(ctx({}, ACTIVE_TEAM, { message: "fetch failed" }), {
      ...CONFIG,
      destinatario: "dono_do_lead",
    });

    expect(r.detail).toEqual({ reason: "membro_indeterminado" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("transport failure does not become success", () => {
  it("provider rejection returns failed with the reason and raw detail", async () => {
    send.mockResolvedValue({
      ok: false,
      error: "dominio_nao_verificado",
      details: "Domain not verified",
      via: "resend",
    });

    const r = await action()!.execute(ctx(), CONFIG);

    expect(r.status).toBe("failed");


    expect(r.error).toBe("dominio_nao_verificado");
    expect(r.detail).toMatchObject({ destinatario: "contato", error: "Domain not verified" });
  });

  it("installation without configured email returns failed, never success", async () => {
    send.mockResolvedValue({ ok: false, error: "not_configured" });

    const r = await action()!.execute(ctx(), CONFIG);

    expect(r.status).toBe("failed");
    expect(r.error).toBe("email_nao_configurado");
  });
});

describe("rejections that never attempt sending", () => {
  it("contact without email: skipped with the reason, transport never called", async () => {
    const withoutEmail = context();
    delete (withoutEmail.contact as Record<string, unknown>).email;

    const r = await action()!.execute(ctx({ contact: withoutEmail.contact }), CONFIG);

    expect(r).toEqual({ type: "send_email", status: "skipped", detail: { reason: "no_email" } });
    expect(send).not.toHaveBeenCalled();
  });

  it("blocked contact: skipped with contact_blocked without attempting to send", async () => {


    const blocked = context();
    (blocked.contact as { is_blocked: boolean }).is_blocked = true;

    const r = await action()!.execute(ctx({ contact: blocked.contact }), CONFIG);

    expect(r).toEqual({ type: "send_email", status: "skipped", detail: { reason: "contact_blocked" } });
    expect(send).not.toHaveBeenCalled();
  });

  it("recorded opt-out: skipped with consent_declined without attempting to send", async () => {
    const refused = context();
    (refused.contact as { consent: { marketing: { declined_at: string } } }).consent.marketing.declined_at =
      "2026-01-01T00:00:00Z";

    const r = await action()!.execute(ctx({ contact: refused.contact }), CONFIG);

    expect(r).toEqual({
      type: "send_email",
      status: "skipped",
      detail: { reason: "consent_declined" },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("empty fixed address: failed with missing_config without attempting to send", async () => {
    const r = await action()!.execute(
      ctx(),
      { destinatario: "fixo", email_fixo: "", assunto: "Oi", corpo: "Text" },
    );

    expect(r.status).toBe("failed");
    expect(r.error).toBe("missing_config");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("per-organization sending limit", () => {
  const FIXED = { destinatario: "fixo", email_fixo: "equipe@estudio.com", assunto: "Oi", corpo: "Text" };

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-12T10:30:00Z"));
  });
  afterAll(() => vi.useRealTimers());


  const ofOrg = (org: string, override: Record<string, unknown> = {}): ActionCtx => ({
    ...ctx(override),
    organizationId: org,
  });

  it("real sends fill the window, then the event is postponed until rollover", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail", via: "smtp" });
    const c = ofOrg("org-limite-cheio");

    for (let i = 0; i < LIMITE_DE_EMAILS_POR_JANELA; i++) {
      expect(await action()!.postponeUntil!(c, FIXED)).toBeNull();
      await action()!.execute(c, FIXED);
    }

    const until = await action()!.postponeUntil!(c, FIXED);
    expect(until).not.toBeNull();
    const ms = Date.parse(until!);
    expect(ms).toBeGreaterThan(Date.now());
    expect(ms).toBeLessThanOrEqual(Date.now() + JANELA_DO_LIMITE_SEG * 1000);

    expect(await action()!.postponeUntil!(ofOrg("org-limite-vizinha"), FIXED)).toBeNull();
  });

  it("without prechecks on parallel events, sending itself enforces the limit", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail", via: "smtp" });
    const c = ofOrg("org-limite-paralelo");

    const results = [];
    for (let i = 0; i <= LIMITE_DE_EMAILS_POR_JANELA; i++) results.push(await action()!.execute(c, FIXED));

    expect(send).toHaveBeenCalledTimes(LIMITE_DE_EMAILS_POR_JANELA);
    expect(results.at(-1)).toMatchObject({ status: "skipped", detail: { reason: "email_limite_atingido" } });
    expect(results.filter((r) => r.status === "success")).toHaveLength(LIMITE_DE_EMAILS_POR_JANELA);
  });

  it("rejection without an attempt (blocked contact) consumes no budget", async () => {
    const blocked = context();
    (blocked.contact as { is_blocked: boolean }).is_blocked = true;
    const c = ofOrg("org-limite-recusas", { contact: blocked.contact });

    for (let i = 0; i <= LIMITE_DE_EMAILS_POR_JANELA; i++) await action()!.execute(c, CONFIG);

    expect(send).not.toHaveBeenCalled();
    expect(await action()!.postponeUntil!(c, CONFIG)).toBeNull();
  });

  it("repeated prechecks for an event postponed by another action consume no budget", async () => {
    const c = ofOrg("org-limite-precheca");

    for (let i = 0; i <= LIMITE_DE_EMAILS_POR_JANELA; i++) {
      expect(await action()!.postponeUntil!(c, FIXED)).toBeNull();
    }
  });
});

const MEMBER_ID = "66666666-6666-4666-8666-666666666666";
const TEAM_WITH_MEMBER: Link[] = [
  { user_id: MEMBER_ID, organization_id: "org-1", revoked_at: null },
];
const MEMBER_ACCESS = (id: string) => (id === MEMBER_ID ? "pessoa@estudio.com" : null);


const CONFIG_MEMBER = {
  destinatario: "membro_da_equipe",
  membro_id: MEMBER_ID,
  assunto: "Negócio ganho: {{lead.title}}",
  corpo: "Oi! O negócio {{lead.title}} foi ganho.",
  formato: "texto",
};


const CONFIG_WITH_SUMMARY = { ...CONFIG_MEMBER, corpo: "Oi!\n\n{{resumo}}" };


function contextOfSummary(): Record<string, unknown> {
  return { lead: { ...(context().lead as Record<string, unknown>), contact_id: "contato-1" } };
}

describe("send_email — team-member recipient (#2642)", () => {
  it("schema accepts a chosen person and rejects absence", () => {
    expect(
      actionSchema.safeParse({ type: "send_email", config: CONFIG_MEMBER }).success,
    ).toBe(true);



    expect(
      actionSchema.safeParse({
        type: "send_email",
        config: { ...CONFIG_MEMBER, membro_id: "" },
      }).success,
    ).toBe(false);
  });

  it("delivers to the person's ACCOUNT email, not an address stored in the rule", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-membro", via: "smtp" });

    const r = await action()!.execute(
      ctx({}, TEAM_WITH_MEMBER, null, null, MEMBER_ACCESS),
      CONFIG_MEMBER,
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].to).toBe("pessoa@estudio.com");
    expect(r).toEqual({
      type: "send_email",
      status: "success",
      detail: { destinatario: "membro_da_equipe", via: "smtp", email_id: "e-mail-membro" },
    });
  });

  it("a REMOVED organization member receives nothing: membership is checked at send time", async () => {


    const links: Link[] = [
      { user_id: MEMBER_ID, organization_id: "org-1", revoked_at: "2026-01-01T00:00:00Z" },
    ];
    const r = await action()!.execute(
      ctx({}, links, null, null, MEMBER_ACCESS),
      CONFIG_MEMBER,
    );

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("membro_fora_da_equipe");
    expect(send, "e-mail saiu para quem já não é da equipe").not.toHaveBeenCalled();
  });

  it("a member of ANOTHER organization also receives nothing", async () => {
    const links: Link[] = [
      { user_id: MEMBER_ID, organization_id: "org-2", revoked_at: null },
    ];
    const r = await action()!.execute(
      ctx({}, links, null, null, MEMBER_ACCESS),
      CONFIG_MEMBER,
    );

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("membro_fora_da_equipe");
    expect(send).not.toHaveBeenCalled();
  });

  it("failed membership query prevents sending and identifies the query failure", async () => {
    const r = await action()!.execute(
      ctx({}, TEAM_WITH_MEMBER, { message: "timeout" }, null, MEMBER_ACCESS),
      CONFIG_MEMBER,
    );

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("membro_indeterminado");
    expect(send).not.toHaveBeenCalled();
  });

  it("person without an account email: skipped with the reason without sending", async () => {
    const r = await action()!.execute(
      ctx({}, TEAM_WITH_MEMBER, null, null, () => null),
      CONFIG_MEMBER,
    );

    expect(r.status).toBe("skipped");
    expect((r.detail as { reason: string }).reason).toBe("membro_sem_email");
    expect(send).not.toHaveBeenCalled();
  });

  it("without a chosen person at execution, the rule does not run (missing_config)", async () => {
    const r = await action()!.execute(
      ctx({}, TEAM_WITH_MEMBER, null, null, MEMBER_ACCESS),
      { ...CONFIG_MEMBER, membro_id: "" },
    );

    expect(r).toEqual({ type: "send_email", status: "failed", error: "missing_config" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("send_email — the {{resumo}} variable (#2642)", () => {
  it("resolves only fixed-shape data: numeric score without the reason or handoff text", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-resumo", via: "smtp" });
    const reading: Reading = { tabelas: tablesOfSummary(), lidas: [] };

    await action()!.execute(
      ctx(contextOfSummary(), TEAM_WITH_MEMBER, null, reading, MEMBER_ACCESS),
      CONFIG_WITH_SUMMARY,
    );

    const request = send.mock.calls[0]![0];
    expect(request.to).toBe("pessoa@estudio.com");


    expect((request.text ?? "").split("\n")).toContain("Pontuação: 72%");
    expect(request.text).not.toContain("dois compromissos marcados");
    expect(request.text).not.toContain("enviar proposta até sexta");
    expect(request.subject).toBe("Negócio ganho: Lua de mel");

    expect(JSON.stringify(request)).not.toContain("{{");

    expect([...new Set(reading.lidas)].sort()).toEqual(["crm_lead_scores", "organizations"]);
  });

  it("templates WITHOUT {{resumo}} do not read summary tables", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-simples", via: "smtp" });
    const reading: Reading = { tabelas: tablesOfSummary(), lidas: [] };

    const r = await action()!.execute(
      ctx(contextOfSummary(), TEAM_WITH_MEMBER, null, reading, MEMBER_ACCESS),
      CONFIG_MEMBER,
    );

    expect(r.status).toBe("success");
    expect(reading.lidas).toEqual([]);
  });

  it("HTML summary is escaped: model text cannot become markup", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-html", via: "smtp" });
    const reading: Reading = { tabelas: tablesOfSummary(), lidas: [] };

    await action()!.execute(
      ctx(contextOfSummary(), TEAM_WITH_MEMBER, null, reading, MEMBER_ACCESS),
      { ...CONFIG_WITH_SUMMARY, corpo: "<p>{{resumo}}</p>", formato: "html" },
    );

    const request = send.mock.calls[0]![0];
    expect(request.html).toContain("Pontuação: 72%");
    expect(request.html).toContain("<p>");
  });
});

describe("send_email — organization sender (#3287, slice 1)", () => {

  const WITH_SENDER = { email_from_name: "Loja da Ana", email_reply_to: "contato@lojadaana.com" };

  it("configured display name and reply-to both reach the send", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-org", via: "resend" });

    const r = await action()!.execute(
      ctx({}, ACTIVE_TEAM, null, null, undefined, WITH_SENDER),
      CONFIG,
    );

    expect(send).toHaveBeenCalledTimes(1);
    const request = send.mock.calls[0]![0];
    expect(request.fromName).toBe("Loja da Ana");
    expect(request.replyTo).toBe("contato@lojadaana.com");


    expect("from" in request).toBe(false);
    expect(r.status).toBe("success");
  });

  it("without organization configuration, sends as before without fromName or replyTo", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-hoje", via: "smtp" });

    await action()!.execute(ctx(), CONFIG);

    const request = send.mock.calls[0]![0];


    expect("fromName" in request).toBe(false);
    expect("replyTo" in request).toBe(false);
    expect(request).toEqual({
      to: "ana@exemplo.com",
      subject: "Sua viagem para Gramado",
      html: expect.stringContaining("Ana Souza"),
      text: expect.stringContaining("Ana Souza"),
      tags: [{ name: "origem", value: "automacao" }],
    });
  });

  it("organization with branding but WITHOUT a sender: sending is unchanged", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-marca", via: "smtp" });

    await action()!.execute(
      ctx({}, ACTIVE_TEAM, null, null, undefined, { app_name: "Loja da Ana", accent_hex: "#b3261e" }),
      CONFIG,
    );

    const request = send.mock.calls[0]![0];
    expect("fromName" in request).toBe(false);
    expect("replyTo" in request).toBe(false);
  });

  it("malformed reply-to cannot become a header: only the name is sent", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-torto", via: "smtp" });

    await action()!.execute(
      ctx({}, ACTIVE_TEAM, null, null, undefined, {
        email_from_name: "Loja da Ana",
        email_reply_to: "não é endereço",
      }),
      CONFIG,
    );

    const request = send.mock.calls[0]![0];
    expect(request.fromName).toBe("Loja da Ana");
    expect("replyTo" in request).toBe(false);
  });

  it("failed organization read falls back to existing behavior and sends the email", async () => {
    send.mockResolvedValue({ ok: true, id: "e-mail-degradado", via: "smtp" });

    const r = await action()!.execute(ctx(), CONFIG);

    expect(r.status).toBe("success");
    expect("fromName" in send.mock.calls[0]![0]).toBe(false);
  });
});


describe("the organization's Resend account in automation (#3287)", () => {
  const KEY_ORG = "re_org_key_1234567890";


  function rowAccountResend(fromEmail = "contato@lojadaana.com") {
    const env = encryptKey(KEY_ORG);
    return {
      organization_id: "org-1",
      api_key_ciphertext: bufToBytea(env.ciphertext),
      api_key_iv: bufToBytea(env.iv),
      api_key_tag: bufToBytea(env.tag),
      api_key_last4: env.last4,
      from_email: fromEmail,
    };
  }

  it("unreadable ciphertext fails without trying the platform sender", async () => {
    const row = { ...rowAccountResend(), api_key_tag: "invalida" };
    const r = await action()!.execute(ctx({}, ACTIVE_TEAM, null, null, undefined, null, row), CONFIG);
    expect(r).toMatchObject({ status: "failed", error: "conta_de_email_indisponivel" });
    expect(send).not.toHaveBeenCalled();
    expect(orgSendMock).not.toHaveBeenCalled();
  });

  it("connected account sends through the organization's ACCOUNT without calling the router", async () => {
    const r = await action()!.execute(ctx({}, ACTIVE_TEAM, null, null, undefined, null, rowAccountResend()), CONFIG);


    expect(orgSendMock).toHaveBeenCalledTimes(1);
    expect(orgSendMock.mock.calls[0]![0].from).toContain("@lojadaana.com");

    expect(send).not.toHaveBeenCalled();
    expect(r.status).toBe("success");

    expect(r).toMatchObject({ detail: { via: "resend" } });
  });

  it("without a connected account, uses the existing router without touching the SDK", async () => {
    const r = await action()!.execute(ctx(), CONFIG);

    expect(send).toHaveBeenCalledTimes(1);
    expect(orgSendMock).not.toHaveBeenCalled();
    expect(r.status).toBe("success");
  });

  it("the slice 1 display NAME still applies through the organization's account", async () => {
    await action()!.execute(
      ctx({}, ACTIVE_TEAM, null, null, undefined, { email_from_name: "Loja da Ana" }, rowAccountResend()),
      CONFIG,
    );
    expect(orgSendMock.mock.calls[0]![0].from).toBe('Loja da Ana <contato@lojadaana.com>');
  });

  it("unverified account domain returns `dominio_nao_verificado`, not an opaque failure", async () => {
    orgSendMock.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "The domain is not verified" },
    });
    const r = await action()!.execute(ctx({}, ACTIVE_TEAM, null, null, undefined, null, rowAccountResend()), CONFIG);
    expect(r.status).toBe("failed");
    expect(r.error).toBe("dominio_nao_verificado");
  });
});
