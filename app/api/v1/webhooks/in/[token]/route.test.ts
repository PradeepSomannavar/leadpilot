import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  argumentos,
  bancoFalso,
  filtros,
  operacao,
  valorDoFiltro,
  type BancoFalso,
  type Cadeia,
  type Resposta,
} from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-novo" })),
  atualizarLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-whatsapp" })),
  moverLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-whatsapp" })),
  banco: undefined as unknown as BancoFalso,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/captacao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registrarCaptacao: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
  updateLeadHandler: h.atualizarLead,
  moveLeadHandler: h.moverLead,
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));

import { POST } from "./route";

const ORG = "org-1";
const TOKEN = "token-da-fonte-0001";
const CONVERSATION_CARD = "lead-whatsapp";

/** The source with reuse ON — the state of whoever opens the issue. */
const SOURCE = {
  id: "fonte-1",
  name: "Integração do produto",
  organization_id: ORG,
  // No secret: the source comes in through the public route (the signature is required on the
  // source's PATCH, not on capture).
  secret_encrypted: null,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: false,
  reuse_open_lead_on_capture: true,
};

const STAGES = [
  { id: "stage-1", name: "Em conversa", position: 1 },
  { id: "stage-2", name: "Teste iniciado", position: 2 },
];

/** The card the CONVERSATION opened, at the source pipeline's entry stage. */
const OPEN_CARD = {
  id: CONVERSATION_CARD,
  contact_id: "contato-1",
  title: "Joana",
  custom_fields: { evento: "conversa_iniciada" },
  pipeline_id: "pipe-1",
  stage_id: "stage-1",
  source: "whatsapp",
  /** Card with no integration identity: it is the adoptable one (#3366, gate 3). */
  external_id: null as string | null,
};

const CONTACT = { id: "contato-1", phone_number: "+5532984793302", name: "Joana" };

interface World {
  fonte: Record<string, unknown>;
  /** What `findLeadByExternalId` finds: `null` = the id is brand new. */
  porExternalId: Record<string, unknown> | null;
  /** The contact's open card in the source pipeline. */
  cardAberto: Record<string, unknown> | null;
  contato: Record<string, unknown> | null;
}

let m: World;

const FAKE_COLUMNS = new Set(["source", "webhook_source_id", "external_id"]);

/** The fake row matches when ALL the chain's filters match. */
function matchesFilters(c: Cadeia, row: Record<string, unknown> | null): boolean {
  if (!row) return false;
  return filtros(c).every(([metodo, column, value]) => {
    if (!FAKE_COLUMNS.has(String(column))) return true;
    if (metodo === "eq") return row[String(column)] === value;
    if (metodo === "is") return (row[String(column)] ?? null) === value;
    return true;
  });
}

function responder(c: Cadeia): Resposta {
  if (c.tabela === "webhook_sources") return { data: m.fonte };
  if (c.tabela === "contacts") {
    const columns = String(argumentos(c, "select")?.[0] ?? "");
    if (columns.includes("is_anonymized")) return { data: { is_anonymized: false } };
    return { data: m.contato ? [m.contato] : [] };
  }
  if (c.tabela === "crm_stages") return { data: STAGES };
  if (c.tabela === "crm_leads") {
    if (operacao(c) === "update") return { data: null };
    if (operacao(c) === "insert") return { data: { id: "lead-novo" } };
    // The lookups by id (the #2316 fast-path and read 2 of the stamp) filter
    // `external_id` — and now also honor whatever came along with it.
    if (valorDoFiltro(c, "eq", "external_id") !== undefined)
      return { data: matchesFilters(c, m.porExternalId) ? m.porExternalId : null };
    return { data: m.cardAberto };
  }
  return { data: null };
}

async function send(body: Record<string, unknown>): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return (await POST(req, { params: Promise.resolve({ token: TOKEN }) })) as Response;
}

/** The reads of the contact's open card — the #3101 question. */
const openCardReads = () =>
  h.banco.cadeias.filter(
    (c) =>
      c.tabela === "crm_leads" &&
      operacao(c) === "select" &&
      valorDoFiltro(c, "eq", "status") === "open",
  );

/** The UPDATEs that stamp the submission id onto the card (the column only exists on them). */
const carimbos = () =>
  h.banco.cadeias.filter((c) => {
    if (c.tabela !== "crm_leads" || operacao(c) !== "update") return false;
    const payload = argumentos(c, "update")?.[0] as Record<string, unknown> | undefined;
    return !!payload && "external_id" in payload;
  });

function lastOutcome(): string | undefined {
  const calls = h.registrar.mock.calls as unknown as Array<[unknown, { outcome?: string }]>;
  return calls.at(-1)?.[1]?.outcome;
}

/** The submission of whoever creates an account in the outside system: new id and new event. */
const TRIAL_SUBMISSION = {
  external_id: "conta-3357",
  nome: "Joana",
  telefone: "+5532984793302",
  evento: "trial_iniciado",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.criarLead.mockResolvedValue({ id: "lead-novo" });
  h.atualizarLead.mockResolvedValue({ id: CONVERSATION_CARD });
  h.moverLead.mockResolvedValue({ id: CONVERSATION_CARD });
  m = {
    fonte: { ...SOURCE },
    porExternalId: null,
    cardAberto: { ...OPEN_CARD },
    contato: { ...CONTACT },
  };
  h.banco = bancoFalso(responder, () => ({}));
});

describe("first submission with a brand-new external_id adopts the open card (#3357)", () => {
  it("⭐ adota o card da conversa e carimba nele o external_id e a fonte — nenhum segundo card", async () => {
    const res = await send(TRIAL_SUBMISSION);

    expect(
      h.criarLead,
      "com a opção ligada o contato ficou com DOIS cards abertos no mesmo funil — o defeito da issue",
    ).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { lead_id: CONVERSATION_CARD } });

    // The submission id now points to the card the team is already working on.
    const feitos = carimbos();
    expect(feitos).toHaveLength(1);
    expect(argumentos(feitos[0]!, "update")?.[0]).toEqual({
      external_id: "conta-3357",
      webhook_source_id: "fonte-1",
    });
    expect(filtros(feitos[0]!)).toEqual([
      ["eq", "organization_id", ORG],
      ["eq", "id", CONVERSATION_CARD],
      ["is", "external_id", null],
    ]);

    // The new event goes INTO IT — not into a new card.
    expect(h.atualizarLead.mock.calls[0]?.[2]).toBe(CONVERSATION_CARD);
    expect(h.atualizarLead.mock.calls[0]?.[3]).toEqual({
      custom_fields: { evento: "trial_iniciado" },
    });
    expect(lastOutcome()).toBe("atualizado");
  });

  it("⭐ the SECOND submission of the same id finds the card ADOPTED by the stamp and matches by id (#3366)", async () => {
    m.porExternalId = {
      ...OPEN_CARD,
      external_id: "conta-3357",
      webhook_source_id: "fonte-1",
    };
    m.fonte = { ...SOURCE, update_existing_lead_on_capture: true };

    const res = await send({ ...TRIAL_SUBMISSION, evento: "trial_ativado", stage: "Teste iniciado" });

    expect(h.criarLead).not.toHaveBeenCalled();
    expect(carimbos()).toHaveLength(0);
    expect(
      openCardReads(),
      "o envio de um id já existente foi procurar card aberto: o id é quem manda",
    ).toHaveLength(0);

    const lookups = h.banco.cadeias.filter(
      (c) =>
        c.tabela === "crm_leads" &&
        operacao(c) === "select" &&
        valorDoFiltro(c, "eq", "external_id") !== undefined,
    );
    expect(lookups).toHaveLength(2);
    expect(valorDoFiltro(lookups[0]!, "eq", "source")).toBe("webhook");
    expect(valorDoFiltro(lookups[1]!, "eq", "webhook_source_id")).toBe("fonte-1");

    expect(h.atualizarLead.mock.calls[0]?.[2]).toBe(CONVERSATION_CARD);
    expect(h.atualizarLead.mock.calls[0]?.[3]).toEqual({
      custom_fields: { evento: "trial_ativado" },
    });
    // The reserved `stage` (#2316) is obeyed on this path — the review's second
    // red case, which died ignored when the card was not found.
    expect(h.moverLead.mock.calls[0]?.[3]).toEqual({ to_stage_id: "stage-2" });
    expect(lastOutcome()).toBe("atualizado");
    expect(res.status).toBe(200);
  });
});

describe("regressions of the external_id path (#3357)", () => {
  it("⭐ an ALREADY existing id keeps ruling: it updates the card OF THE ID, and the contact's open card is not touched", async () => {
    m.fonte = { ...SOURCE, update_existing_lead_on_capture: true };
    // The card THIS route created: `source: "webhook"` with the submission id — the
    // usual read finds it on the first try (#3366).
    m.porExternalId = {
      ...OPEN_CARD,
      id: "lead-do-id",
      source: "webhook",
      external_id: "conta-3357",
      webhook_source_id: "fonte-1",
    };
    // The contact HAS another open card in the pipeline — and it must not become the target.
    m.cardAberto = { ...OPEN_CARD, id: "lead-outro-card" };

    const res = await send(TRIAL_SUBMISSION);

    expect(h.criarLead).not.toHaveBeenCalled();
    expect(openCardReads()).toHaveLength(0);
    expect(carimbos()).toHaveLength(0);
    expect(
      h.banco.cadeias.filter(
        (c) =>
          c.tabela === "crm_leads" &&
          operacao(c) === "select" &&
          valorDoFiltro(c, "eq", "external_id") !== undefined,
      ),
      "o card `source: \"webhook\"` foi achado na leitura de sempre: a do carimbo não roda",
    ).toHaveLength(1);
    expect(h.atualizarLead.mock.calls[0]?.[2]).toBe("lead-do-id");
    expect(lastOutcome()).toBe("atualizado");
    expect(res.status).toBe(200);
  });

  it("⭐ option OFF: the first submission with a brand-new id creates the card as it does today", async () => {
    m.fonte = { ...SOURCE, reuse_open_lead_on_capture: false };

    const res = await send(TRIAL_SUBMISSION);

    expect(openCardReads()).toHaveLength(0);
    expect(carimbos()).toHaveLength(0);
    expect(h.criarLead).toHaveBeenCalledTimes(1);
    const leadInput = h.criarLead.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(leadInput.external_id).toBe("conta-3357");
    expect(leadInput.contact_id).toBe("contato-1");
    expect(leadInput.pipeline_id).toBe("pipe-1");
    expect(leadInput.stage_id).toBe("stage-1");
    expect(lastOutcome()).toBe("criado");
    expect(await res.json()).toEqual({ data: { lead_id: "lead-novo" } });
  });

  it("⭐ a second DISTINCT id of the same contact creates the second id's card — two ids, two cards (#3366)", async () => {
    // The state the first submission left: the contact's card is OPEN and already
    // answers to id A. The submission of id B arrives right after.
    m.cardAberto = {
      ...OPEN_CARD,
      external_id: "conta-3357",
      webhook_source_id: "fonte-1",
    };

    const res = await send({ ...TRIAL_SUBMISSION, external_id: "conta-9999" });

    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect((h.criarLead.mock.calls[0]?.[2] as Record<string, unknown>).external_id).toBe("conta-9999");
    expect(
      carimbos(),
      "o carimbo tentou trocar a identidade do card que já respondia por outro id",
    ).toHaveLength(0);
    expect(lastOutcome()).toBe("criado");
    expect(res.status).toBe(200);
  });

  it("an open card stamped by ANOTHER source is also not adopted (#3366)", async () => {
    m.cardAberto = {
      ...OPEN_CARD,
      external_id: "conta-de-outra-fonte",
      webhook_source_id: "fonte-outra",
    };

    await send(TRIAL_SUBMISSION);

    // Writing over another source's card would be source A rewriting the
    // card that B identifies — the same question as gate 2 of the resend.
    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect(carimbos()).toHaveLength(0);
    expect(lastOutcome()).toBe("criado");
  });

  it("⭐ ABSENT column (installation without the migration): also creates the card as it does today", async () => {
    const withoutColumn = { ...SOURCE } as Record<string, unknown>;
    delete withoutColumn.reuse_open_lead_on_capture;
    m.fonte = withoutColumn;

    await send(TRIAL_SUBMISSION);

    expect(openCardReads()).toHaveLength(0);
    expect(carimbos()).toHaveLength(0);
    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect(lastOutcome()).toBe("criado");
  });

  it("⭐ contact with no open card in the source pipeline: creates the card as it does today", async () => {
    m.cardAberto = null;

    const res = await send(TRIAL_SUBMISSION);

    expect(openCardReads()).toHaveLength(1);
    expect(carimbos()).toHaveLength(0);
    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect(lastOutcome()).toBe("criado");
    expect(res.status).toBe(200);
  });

  it("the stamp is compare-and-set: two simultaneous first submissions do not rewrite the winner's id", async () => {
    await send(TRIAL_SUBMISSION);

    const feitos = carimbos();
    expect(feitos).toHaveLength(1);
    expect(
      filtros(feitos[0]!),
      "sem o compare-and-set o segundo envio simultâneo sobrescreveria o id do vencedor — o retry do outro abriria um terceiro card",
    ).toContainEqual(["is", "external_id", null]);
  });
});

describe("the edges of gate 3 (#3366)", () => {
  it("⭐ a submission WITHOUT external_id keeps reusing the open card that already has an id — the gate applies only to submissions WITH an id (#3101)", async () => {
    m.cardAberto = { ...OPEN_CARD, external_id: "conta-3357", webhook_source_id: "fonte-1" };
    const { external_id: _withoutId, ...withoutId } = TRIAL_SUBMISSION;

    const res = await send(withoutId);

    expect(h.criarLead, "o envio sem id abriu um segundo card ao lado do card com id").not.toHaveBeenCalled();
    expect(carimbos()).toHaveLength(0);
    expect(h.atualizarLead.mock.calls[0]?.[2]).toBe(CONVERSATION_CARD);
    expect(lastOutcome()).toBe("atualizado");
    expect(res.status).toBe(200);
  });

  it("a submission WITHOUT external_id does not reuse the card of ANOTHER webhook source", async () => {
    m.cardAberto = { ...OPEN_CARD, webhook_source_id: "fonte-outra" };
    const { external_id: _withoutId, ...withoutId } = TRIAL_SUBMISSION;

    await send(withoutId);

    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(lastOutcome()).toBe("criado");
  });

  it("a submission WITH an id does not adopt a card from ANOTHER source even when the card has no id yet", async () => {
    m.cardAberto = { ...OPEN_CARD, webhook_source_id: "fonte-outra" };

    await send(TRIAL_SUBMISSION);

    expect(h.criarLead).toHaveBeenCalledTimes(1);
    expect(carimbos()).toHaveLength(0);
    expect(lastOutcome()).toBe("criado");
  });

  it("⭐ an open card that already has THIS id (the race winner stamped between the two reads) is adopted, not duplicated", async () => {
    // Two simultaneous first submissions of the same id: the loser read the id as
    // brand new, and when it went to read the open card the winner had already stamped it.
    m.cardAberto = { ...OPEN_CARD, external_id: "conta-3357", webhook_source_id: "fonte-1" };

    const res = await send(TRIAL_SUBMISSION);

    expect(h.criarLead, "a corrida de dois primeiros envios abriu um segundo card").not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ data: { lead_id: CONVERSATION_CARD } });
  });

  it("⭐ second submission of the same id with \"Update the existing card\" OFF: success and an untouched card (what the fragment states)", async () => {
    m.porExternalId = { ...OPEN_CARD, external_id: "conta-3357", webhook_source_id: "fonte-1" };
    // Only "Reuse" on — `update_existing_lead_on_capture: false` is the SOURCE default.

    const res = await send({ ...TRIAL_SUBMISSION, evento: "trial_ativado" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { lead_id: CONVERSATION_CARD } });
    expect(h.criarLead).not.toHaveBeenCalled();
    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(carimbos()).toHaveLength(0);
    expect(openCardReads()).toHaveLength(0);
    expect(lastOutcome()).toBe("duplicado");
  });
});

describe("capture passes `manterForaDaLista` on all three writes (#3508)", () => {
  const SUBMISSION_WITH_OPTION = { nome: "Joana", telefone: "+553****3302", estado: "sao paulo" };

  it("creation: the form value reaches the handler, and the option goes along", async () => {
    m.fonte = { ...SOURCE, reuse_open_lead_on_capture: false };
    m.cardAberto = null;

    await send(SUBMISSION_WITH_OPTION);

    const leadInput = h.criarLead.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(leadInput.custom_fields).toMatchObject({ estado: "sao paulo" });
    expect(
      h.criarLead.mock.calls[0]?.[3],
      "sem a opção, um formulário com valor fora da lista derrubaria a captação inteira",
    ).toEqual({ exigirCamposDaEtapa: false, exigirPadraoDoCampo: false, manterForaDaLista: true });
  });

  it("resend of an already known id: the update does not refuse either", async () => {
    m.porExternalId = { ...OPEN_CARD, external_id: "conta-3357", webhook_source_id: "fonte-1" };
    m.fonte = { ...SOURCE, update_existing_lead_on_capture: true };

    await send({ ...SUBMISSION_WITH_OPTION, external_id: "conta-3357" });

    expect(h.atualizarLead).toHaveBeenCalledTimes(1);
    expect(h.atualizarLead.mock.calls[0]?.[4]).toEqual({ manterForaDaLista: true });
  });

  it("adopted open card: the card update carries the same option", async () => {
    await send({ ...TRIAL_SUBMISSION, external_id: "conta-3508", estado: "sao paulo" });

    expect(h.atualizarLead).toHaveBeenCalledTimes(1);
    expect(h.atualizarLead.mock.calls[0]?.[4]).toEqual({ manterForaDaLista: true });
  });
});
