import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const org = randomUUID(), otherOrg = randomUUID(), ana = randomUUID(), bruno = randomUUID();

beforeAll(() => {
  sql(`insert into auth.users (id, email) values ('${ana}', 'dono-ana@invariant.test'), ('${bruno}', 'dono-bruno@invariant.test');
    insert into organizations (id, slug, legal_name, display_name) values
      ('${org}', '${org}', 'Org', 'Org'), ('${otherOrg}', '${otherOrg}', 'Vizinha', 'Vizinha');
    insert into agent_inbox_items (organization_id, para_user_id, kind, title, ref_kind, ref_id) values
      ('${org}', null, 'other', 'Da empresa', null, null),
      ('${org}', '${ana}', 'task_due', 'Da Ana', 'task', '${randomUUID()}'),
      ('${org}', '${bruno}', 'task_overdue', 'Do Bruno', 'task', '${randomUUID()}'),
      ('${otherOrg}', '${ana}', 'task_due', 'Da vizinha', 'task', '${randomUUID()}');`);
});

const titlesVisible = (user: string) =>
  lastLine(sql(`select string_agg(title, '|' order by title) from agent_inbox_items
    where organization_id = '${org}' and (para_user_id is null or para_user_id = '${user}');`));

describe("notification from the Center with recipient (0689)", () => {
  it("the column is optional and references auth.users with on delete cascade", () => {
    expect(lastLine(sql(`select is_nullable from information_schema.columns
      where table_schema='public' and table_name='agent_inbox_items' and column_name='para_user_id';`))).toBe("YES");
    expect(lastLine(sql(`select confdeltype::text || ':' || confrelid::regclass::text from pg_constraint
      where conrelid = 'public.agent_inbox_items'::regclass and contype = 'f'
        and conkey = array[(select attnum from pg_attribute where attrelid = 'public.agent_inbox_items'::regclass and attname = 'para_user_id')];`))).toBe("c:auth.users");
  });

  it("each person sees the company's warning and theirs, never that of their colleague or that of another organization", () => {
    expect(titlesVisible(ana)).toBe("Da Ana|Da empresa");
    expect(titlesVisible(bruno)).toBe("Da empresa|Do Bruno");
  });

  it("deleting the person takes their personal notice, and the company's notice is", () => {
    sql(`delete from auth.users where id = '${bruno}';`);
    expect(lastLine(sql(`select count(*) from agent_inbox_items where title = 'Do Bruno';`))).toBe("0");
    expect(lastLine(sql(`select count(*) from agent_inbox_items where title = 'Da empresa' and organization_id = '${org}';`))).toBe("1");
  });
});
