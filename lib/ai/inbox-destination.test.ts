import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { KIND_LABEL } from "./agent-inbox-copy";
import { NOTICE_POLICIES, NOTICE_REFERENCES, resolveNoticeDestinations } from "./inbox-destination";
import { logger } from "@/lib/logger";
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
const ORG = "00000000-0000-4000-8000-000000000001";
const ID = "00000000-0000-4000-8000-000000000002";
const missing = "00000000-0000-4000-8000-000000000003";
const PIPELINE = "00000000-0000-4000-8000-000000000004";
const warning = (kind = "handoff", ref_kind: string | null = "conversation", ref_id: string | null = ID) => ({ kind, ref_kind, ref_id });
function reader(rows = [ID], failure = false, pipelineVisible = true) {
  const queries: { table: string; org?: string; ids?: string[]; archived?: boolean }[] = [];
  const client = { from(table: string) {
    const q = { table } as typeof queries[number]; queries.push(q);
    const chain = {
      select: () => chain,
      eq: (key: string, value: string) => { expect(key).toBe("organization_id"); q.org = value; return chain; },
      in: (key: string, ids: string[]) => { expect(key).toBe("id"); q.ids = ids; return chain; },
      is: (key: string, value: null) => { expect([key, value]).toEqual(["archived_at", null]); q.archived = true; return chain; },
      then: (resolve: (data: unknown) => unknown) => Promise.resolve({ data: table === "crm_pipelines" ? pipelineVisible ? [{ id: PIPELINE }] : [] : rows.map(id => ({ id, pipeline_id: PIPELINE })), error: failure ? { message: "SECRET payload" } : null }).then(resolve),
    };
    return chain;
  } } as unknown as SupabaseClient;
  return { client, queries };
}
describe("Central destinations", () => {
  it("Meet notification opens only an agent-visible appointment and preserves resolver vetoes", async () => {
    for (const [role, rows, failure, state] of [
      ["agent", [ID], false, "disponivel"],
      ["viewer", [ID], false, "sem_permissao"],
      ["agent", [], false, "indisponivel"],
      ["agent", [ID], true, "indisponivel"],
    ] as const) {
      const l = reader([...rows], failure);
      const [item] = await resolveNoticeDestinations(l.client, ORG, role, [warning("other", "appointment")]);
      expect(item?.destination.estado).toBe(state);
      if (state === "disponivel") expect(item?.destination).toMatchObject({ href: `/app/agenda?compromisso=${ID}`, rotulo: "Open appointment" });
      else expect(item?.destination).not.toHaveProperty("href");
      expect(l.queries).toEqual(role === "viewer" ? [] : [{ table: "calendar_appointments", org: ORG, ids: [ID] }]);
    }
    const l = reader();
    const [invalidPair] = await resolveNoticeDestinations(l.client, ORG, "admin", [warning("handoff", "appointment")]);
    expect(invalidPair?.destination).not.toHaveProperty("href");
    expect(l.queries).toHaveLength(0);
  });
  it("every category has a policy", () => expect(Object.keys(NOTICE_POLICIES).sort()).toEqual(Object.keys(KIND_LABEL).sort()));
  it.each([
    ["handoff", "conversation", `/app/inbox/${ID}`], ["job_dead", "conversation", `/app/inbox/${ID}`],
    ["handoff", "contact", `/app/contacts/${ID}`], ["other", "lead", `/app/pipelines/${PIPELINE}?lead=${ID}`],
    ["followup_dead", "followup_enrollment", `/app/ai/followups/enrollments/${ID}`],
    ["qr_rescan", "channel_session", "/app/connections"], ["conhecimento_nao_indexado", "ai_knowledge_source", "/app/ai/knowledge/sources"],
    ["other", "agenda_reminder_sender", "/app/settings/tenant/agenda"],
    ["other", "ai_provider_credential", "/app/ai/credentials"],

    ["other", "agent_case", `/app/ai/cases?caso=${ID}`],

    ["other", "automation_rule_run", "/app/webhooks?aba=atividade"],
  ])("%s/%s opens only real context", async (kind, ref, href) => {
    const l = reader(); const [item] = await resolveNoticeDestinations(l.client, ORG, "admin", [warning(kind, ref)]);
    expect(item?.destination).toMatchObject({ estado: "disponivel", href });
    expect(l.queries[0]?.org).toBe(ORG);
    if (ref === "channel_session") expect(l.queries[0]?.archived).toBe(true);
  });
  it("queries by type and deduplicates IDs without N+1", async () => {
    const l = reader();
    await resolveNoticeDestinations(l.client, ORG, "agent", [...Array.from({ length: 150 }, () => warning()), warning("handoff", "contact")]);
    expect(l.queries).toEqual([{ table: "conversations", org: ORG, ids: [ID] }, { table: "contacts", org: ORG, ids: [ID] }]);
  });
  it("a deal without a visible pipeline opens neither a generic collection nor another tenant", async () => {
    const l = reader([ID], false, false);
    const [item] = await resolveNoticeDestinations(l.client, ORG, "agent", [warning("other", "lead")]);
    expect(item?.destination.estado).toBe("indisponivel");
    expect(l.queries).toEqual([{ table: "crm_leads", org: ORG, ids: [ID] }, { table: "crm_pipelines", org: ORG, ids: [PIPELINE] }]);
  });
  it.each(["agent", "manager"] as const)("%s receives no admin connection", async role => {
    const l = reader(); const [item] = await resolveNoticeDestinations(l.client, ORG, role, [warning("qr_rescan", "channel_session")]);
    expect(item?.destination.estado).toBe("sem_permissao"); expect(l.queries).toHaveLength(0);
  });
  it("manager gets usage/library while agent gets guidance only", async () => {
    for (const role of ["agent", "manager"] as const) {
      const items = await resolveNoticeDestinations(reader().client, ORG, role, [warning("budget_warning", "ai_budget", ORG), warning("conhecimento_nao_indexado", "ai_knowledge_source")]);
      expect(items.map(i => i.destination.estado)).toEqual(Array(2).fill(role === "agent" ? "sem_permissao" : "disponivel"));
    }
  });
  it.each([null, "not-a-uuid", missing])("ref %s does not become a URL", async id => {
    const [item] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning("handoff", "conversation", id)]);
    expect(item?.destination.estado).toBe("indisponivel"); expect(item?.destination).not.toHaveProperty("href");
  });
  it("zero RLS rows, deletion and errors are indistinguishable; sanitized diagnostics", async () => {
    const denied = await resolveNoticeDestinations(reader([]).client, ORG, "agent", [warning()]);
    const error = await resolveNoticeDestinations(reader([ID], true).client, ORG, "agent", [warning()]);
    expect(error).toEqual(denied);
    expect(logger.warn).toHaveBeenLastCalledWith(expect.any(String), { referencia: "conversation", quantidade: 1 });
  });
  it.each(["budget_exceeded", "risk_backlog_seeded", "reactivation_expired"])("%s accepts only the active org", async kind => {
    const ref = kind === "budget_exceeded" ? "ai_budget" : "organization";
    const items = await resolveNoticeDestinations(reader().client, ORG, "admin", [warning(kind, ref, ORG), warning(kind, ref, ID)]);
    expect(items[0]?.destination.estado).toBe("disponivel"); expect(items[1]?.destination.estado).toBe("indisponivel");
  });
  it("unknown kind/ref, invalid pairs and arbitrary URLs fail closed", async () => {
    const l = reader(); const items = await resolveNoticeDestinations(l.client, ORG, "admin", [warning("novo"), warning("handoff", "https://evil.test"), warning("handoff", "channel_session"), warning("__proto__"), warning("other", "__proto__")]);
    expect(items.every(i => !("href" in i.destination))).toBe(true); expect(l.queries).toHaveLength(0);
  });
  it("technical references invent no screen; models without IDs open the Partner channel", async () => {
    const items = await resolveNoticeDestinations(reader().client, ORG, "admin", [warning("job_dead", "job_queue"), warning("channel_template_review", null, null), warning("contact_proposal_expired", "organization", ORG)]);
    expect(items[0]?.destination.estado).toBe("sem_destino");
    expect(items[1]?.destination).toMatchObject({ href: "/app/connections?aba=parceiro&sub=templates", orientacao: expect.stringContaining("doesn't identify") });
    expect(items[2]?.destination.estado).toBe("sem_destino");
  });
  it("reactivation opens Inbox without a reference, only for service agents", async () => {
    const [agent] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning("org_reativada", null, null)]);
    expect(agent?.destination).toEqual({
      estado: "disponivel",
      href: "/app/inbox",
      rotulo: "Open the Inbox",
      orientacao: NOTICE_POLICIES.org_reativada.orientacao,
    });
    const [read] = await resolveNoticeDestinations(reader().client, ORG, "viewer", [warning("org_reativada", null, null)]);
    expect(read?.destination.estado).toBe("sem_permissao");

    const [withRef] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning("org_reativada", "organization", ORG)]);
    expect(withRef?.destination.estado).toBe("indisponivel");
  });

  it("Jev notification opens the conversation as Open conversation, only for authorized viewers", async () => {
    for (const kind of ["jev_pedido_de_humano", "jev_parar_de_receber"]) {
      const [visible] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning(kind)]);
      expect(visible?.destination, kind).toEqual({ estado: "disponivel", rotulo: "Open the conversation", href: `/app/inbox/${ID}` });
      // A RLS da conversa decide: fora do alcance de quem lê, nem o link.
      const [hidden] = await resolveNoticeDestinations(reader([]).client, ORG, "agent", [warning(kind)]);
      expect(hidden?.destination.estado, kind).toBe("indisponivel");
    }
  });
  it("interrupted catalog presentation (other → conversation) opens only for authorized viewers", async () => {
    const [admin] = await resolveNoticeDestinations(reader().client, ORG, "admin", [warning("other", "conversation")]);
    expect(admin?.destination).toEqual({ estado: "disponivel", rotulo: "Open conversation", href: `/app/inbox/${ID}` });
    // Fora do alcance da RLS de quem lê: nem o link, nem a existência.
    const [hidden] = await resolveNoticeDestinations(reader([]).client, ORG, "agent", [warning("other", "conversation")]);
    expect(hidden?.destination.estado).toBe("indisponivel");
    const [viewer] = await resolveNoticeDestinations(reader().client, ORG, "viewer", [warning("other", "conversation")]);
    expect(viewer?.destination.estado).toBe("sem_permissao");
  });

  it("PLAN AI cap takes admins to the plan screen only with the active org", async () => {


    const [admin, otherOrg] = await resolveNoticeDestinations(reader().client, ORG, "admin", [
      warning("budget_exceeded", "plano", ORG),
      warning("budget_exceeded", "plano", ID),
    ]);
    expect(admin?.destination).toEqual({
      estado: "disponivel",
      href: "/app/settings/billing",
      rotulo: "Open plan and billing",
    });
    expect(otherOrg?.destination.estado).toBe("indisponivel");
    const [manager] = await resolveNoticeDestinations(reader().client, ORG, "manager", [
      warning("budget_exceeded", "plano", ORG),
    ]);
    expect(manager?.destination.estado).toBe("sem_permissao");
  });

  it("billing notification takes admins to Plan and billing with or without a reference", async () => {
    const [fromRule, fromAiCap, fromOtherOrg] = await resolveNoticeDestinations(reader().client, ORG, "admin", [
      warning("cobranca", null, null),
      warning("cobranca", "plano", ORG),
      warning("cobranca", "plano", ID),
    ]);
    expect(fromRule?.destination).toEqual({
      estado: "disponivel",
      href: "/app/settings/billing",
      rotulo: "Open plan and billing",
      orientacao: NOTICE_POLICIES.cobranca.orientacao,
    });
    expect(fromAiCap?.destination).toEqual({
      estado: "disponivel",
      href: "/app/settings/billing",
      rotulo: "Open plan and billing",
    });
    expect(fromOtherOrg?.destination.estado).toBe("indisponivel");

    const [manager] = await resolveNoticeDestinations(reader().client, ORG, "manager", [warning("cobranca", null, null)]);
    expect(manager?.destination.estado).toBe("sem_permissao");
  });

  it("accepts English DB kinds/ref_kinds and preserves the original row shape", async () => {
    const [billing] = await resolveNoticeDestinations(reader().client, ORG, "admin", [warning("billing", "plan", ORG)]);
    expect(billing?.destination).toEqual({
      estado: "disponivel",
      href: "/app/settings/billing",
      rotulo: "Open plan and billing",
    });
    expect(billing).toMatchObject({ kind: "billing", ref_kind: "plan", ref_id: ORG });

    const [reminder] = await resolveNoticeDestinations(reader().client, ORG, "manager", [warning("other", "calendar_reminder_sender")]);
    expect(reminder?.destination).toMatchObject({ estado: "disponivel", href: "/app/settings/tenant/agenda" });
    expect(reminder).toMatchObject({ kind: "other", ref_kind: "calendar_reminder_sender" });

    for (const kind of ["jev_human_request", "jev_opt_out_request"]) {
      const [item] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning(kind)]);
      expect(item?.destination, kind).toMatchObject({ estado: "disponivel", href: `/app/inbox/${ID}` });
      expect(item?.kind).toBe(kind);
    }

    const [expired] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning("routing_ai_wait_expired")]);
    expect(expired?.destination).toMatchObject({ estado: "disponivel", href: `/app/inbox/${ID}` });
    expect(expired?.kind).toBe("routing_ai_wait_expired");
  });

  it("a stuck send represents one conversation, not all conversations", async () => {
    const [item] = await resolveNoticeDestinations(reader().client, ORG, "agent", [warning("message_send_stuck")]);
    expect(item?.destination).toMatchObject({ rotulo: "Open an affected conversation" });
  });
});

it("legacy-agent repair has a typed destination only for admins and visible entities",async()=>{
 const item=warning('other','ai_agent');
 const [admin]=await resolveNoticeDestinations(reader().client,ORG,'admin',[item]);
 expect(admin?.destination).toMatchObject({estado:'disponivel',href:`/app/ai/agents/${ID}`});
 for(const role of ['viewer','agent','manager'] as const){
  const [denied]=await resolveNoticeDestinations(reader().client,ORG,role,[item]);
  expect(denied?.destination.estado).toBe('sem_permissao');
 }
 const [foreign]=await resolveNoticeDestinations(reader([]).client,ORG,'admin',[item]);
 expect(foreign?.destination.estado).toBe('indisponivel');
});
