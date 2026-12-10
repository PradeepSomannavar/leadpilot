import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const BASELINE = read("supabase/baseline.sql");


function lastDefinitionOfAssign(): string {
  const brand = "create or replace function public.fn_conversation_assign(";
  const start = BASELINE.lastIndexOf(brand);
  expect(start, "fn_conversation_assign sumiu do baseline").toBeGreaterThan(-1);
  const end = BASELINE.indexOf("$function$;", start);
  expect(end, "fn_conversation_assign sem fecho $function$").toBeGreaterThan(start);
  return BASELINE.slice(start, end);
}

describe("#4019 — each owner change path passes through the single port", () => {

  const PATHS: Array<[string, string, string[]]> = [
    [
      "transferir (tela)",
      "app/api/v1/conversations/[id]/transfer/route.ts",
      ['rpc("fn_conversation_assign"', 'p_reason: "transfer"'],
    ],
    [
      "assumir (botão Assumir e Iniciar conversa)",
      "lib/inbox/take-over-conversation.ts",
      ['rpc("fn_conversation_assign"', 'p_reason: "claim"'],
    ],
    [
      "assumir (rota /claim, pelo mesmo helper)",
      "app/api/v1/conversations/[id]/claim/route.ts",
      ["takeOverConversationWithEffects"],
    ],
    [
      "reativar o bot (libera a conversa para a IA)",
      "lib/escalation/resume.ts",
      ['rpc("fn_conversation_assign"', 'p_reason: "release"', "p_to_user_id: null"],
    ],
    [
      "fora da tela (MCP crm_assign_conversation)",
      "lib/mcp/tools/governance.ts",
      ['rpc("fn_conversation_assign"'],
    ],
    [
      "fila automática (worker de roteamento)",
      "lib/routing/worker.ts",
      ['rpc("fn_channel_routing_claim"'],
    ],
    [
      "passagem para humano (MCP)",
      "lib/mcp/tools/handoff.ts",
      ['rpc("fn_channel_routing_claim"'],
    ],
  ];

  for (const [name, file, excerpts] of PATHS) {
    it(`${name} — ${file}`, () => {
      const source = read(file);
      for (const excerpt of excerpts) {
        expect(source, `${file} não contém ${excerpt}`).toContain(excerpt);
      }
    });
  }

  it("no conversation route writes the business owner outside the single door", () => {
    const routes = [
      "app/api/v1/conversations/[id]/transfer/route.ts",
      "app/api/v1/conversations/[id]/claim/route.ts",
      "app/api/v1/conversations/[id]/reactivate-bot/route.ts",
      "lib/inbox/take-over-conversation.ts",
      "lib/mcp/tools/governance.ts",
      "lib/mcp/tools/handoff.ts",
    ];
    for (const route of routes) {
      const source = read(route);
      expect(source, `${route} mexe em crm_leads por fora da fn_conversation_assign`).not.toMatch(
        /from\("crm_leads"\)[\s\S]{0,200}?\.update\(\{[^}]*owner_user_id/,
      );
    }
  });

  it("worker adoption only touches businesses WITHOUT an owner (neither human nor AI agent)", () => {
    const source = read("lib/routing/worker.ts");
    const start = source.indexOf('from("crm_leads")');
    expect(start).toBeGreaterThan(-1);
    const excerpt = source.slice(start, start + 900);
    expect(excerpt).toContain('.is("owner_user_id", null)');
    expect(excerpt).toContain('.is("owner_agent_id", null)');
  });
});

describe("#4019 — writing the deal within the single door and the crm_leads RLS", () => {
  it("the single door takes the business open when the contact has only ONE", () => {
    const fn = lastDefinitionOfAssign();
    expect(fn).toContain("-- ─── #4019: o NEGÓCIO ABERTO do contato acompanha o dono novo");
    expect(fn).toContain("l.status = 'open'");
    expect(fn).toContain("set owner_user_id = p_to_user_id");
    expect(fn).toContain("owner_kind = 'user'");
  });

  it("only 'transfer' takes business that is ALREADY responsible (the rest just fill in blanks)", () => {
    const fn = lastDefinitionOfAssign();
    expect(fn).toContain("v_so_sem_dono boolean := p_negocio_so_sem_dono or p_reason is distinct from 'transfer'");
    expect(fn).toContain("v_negocio.owner_user_id is null and v_negocio.owner_agent_id is null");
  });

  it("⭐ to be defined DOES NOT loosen RLS: requires fn_can_view_lead in the current manager AND in the new one", () => {
    const fn = lastDefinitionOfAssign();
    expect(fn).toContain("auth.uid() is null");
    expect(fn).toMatch(
      /public\.fn_can_view_lead\(p_organization_id, v_negocio\.owner_user_id\)[\s\S]{0,120}public\.fn_can_view_lead\(p_organization_id, p_to_user_id\)/,
    );
  });

  it("a policy crm_leads_update continua visibility-aware (USING e WITH CHECK)", () => {
    const start = BASELINE.lastIndexOf('create policy "crm_leads_update"');
    expect(start).toBeGreaterThan(-1);
    const policy = BASELINE.slice(start, BASELINE.indexOf("create policy \"crm_leads_delete\"", start));


    expect(policy.match(/fn_can_view_lead\(organization_id, owner_user_id\)/g)).toHaveLength(2);
    expect(policy).toContain("with check");
  });

  it("path 1 and path 4 remain UNTOUCHED — product decision, not accident", () => {

    const fn = lastDefinitionOfAssign();
    expect(fn).toContain("if v_negocios = 1 then");

    const invariante = read("tests/invariants/negocio-aberto-acompanha-o-dono.test.ts");
    expect(invariante).toContain("caminho 1: atendente transfere em own_and_unassigned");
  });
});
