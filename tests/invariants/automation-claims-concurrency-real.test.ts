import { spawn } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORGS = ["b3267000-0000-4000-8000-000000000001", "b3267000-0000-4000-8000-000000000002"];
const RULES = ["b3267000-1111-4000-8000-000000000001", "b3267000-1111-4000-8000-000000000002"];
const CONTACTS = ["b3267000-2222-4000-8000-000000000001", "b3267000-2222-4000-8000-000000000002", "b3267000-2222-4000-8000-000000000003"];
const reservation = (org: string, rule: string, contact: string) => `with w as (
  insert into automation_rule_contact_claims(organization_id,rule_id,contact_id) values('${org}','${rule}','${contact}')
  on conflict(organization_id,rule_id,contact_id) do nothing returning 1) select count(*) from w;`;

beforeAll(() => {
  for (let i = 0; i < ORGS.length; i++) {
    sql(`insert into organizations(id,slug,legal_name,display_name) values('${ORGS[i]}','corrida-3267-${i}','Corrida sintética','Corrida sintética');
      insert into automation_rules(id,organization_id,name,trigger_event) values('${RULES[i]}','${ORGS[i]}','Corrida sintética','lead.created');`);
  }
  sql(`insert into contacts(id,organization_id,name) values('${CONTACTS[0]}','${ORGS[0]}','Primeiro sintético'),
    ('${CONTACTS[1]}','${ORGS[0]}','Segundo sintético'),('${CONTACTS[2]}','${ORGS[1]}','Outro tenant sintético');`);
});

describe("#3267 — real reservation serializes two workers", () => {
  it("the loser waits for commit and receives zero; other contact and tenant remain free", async () => {
    const container = process.env.TEST_DB_CONTAINER;
    if (!container) throw new Error("rode via pnpm test:db");
    const open = () => spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", "-"]);
    const follow = (p: ReturnType<typeof open>) => {
      let output = "", error = "";
      p.stdout.on("data", (s) => { output += s.toString(); });
      p.stderr.on("data", (s) => { error += s.toString(); });
      const end = new Promise<string>((resolves, reject) => {
        p.once("error", reject);
        p.once("close", (code) => code === 0 ? resolves(output.trim()) : reject(new Error(`psql ${code}: ${error}`)));
      });

      void end.catch(() => {});
      return { fim: end, saida: () => output };
    };
    const a = open(), one = follow(a);
    const b = open(), two = follow(b);
    try {
      a.stdin.write(`begin; ${reservation(ORGS[0]!, RULES[0]!, CONTACTS[0]!)}\n\\echo RESERVA_TOMADA\n`);
      await expect.poll(one.saida, { timeout: 10_000, interval: 50 }).toContain("RESERVA_TOMADA");
      b.stdin.end(`set application_name='codex-3267-claim-corrida'; ${reservation(ORGS[0]!, RULES[0]!, CONTACTS[0]!)}`);
      await expect.poll(() => sql("select count(*) from pg_stat_activity where application_name='codex-3267-claim-corrida' and wait_event_type='Lock'"), { timeout: 10_000, interval: 50 }).toBe("1");
      a.stdin.end("commit;\n");
      const [first, second] = await Promise.all([one.fim, two.fim]);
      expect(first.split("\n")[0]).toBe("1");
      expect(second).toBe("0");
      expect(sql(`select count(*) from automation_rule_contact_claims where rule_id='${RULES[0]}' and contact_id='${CONTACTS[0]}'`)).toBe("1");
      expect(sql(reservation(ORGS[0]!, RULES[0]!, CONTACTS[1]!))).toBe("1");
      expect(sql(reservation(ORGS[1]!, RULES[1]!, CONTACTS[2]!))).toBe("1");
    } finally {
      if (!a.stdin.writableEnded) a.stdin.end("rollback;\n");
      if (!b.stdin.writableEnded) b.stdin.end();
      await Promise.allSettled([one.fim, two.fim]);
    }
  });
});
