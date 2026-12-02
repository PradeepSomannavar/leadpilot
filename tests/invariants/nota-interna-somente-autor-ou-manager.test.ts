import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";


const NOTE_OF_B = "d0d0d0d0-0503-4000-8000-000000000001";

const PROBE_UPDATE = "d0d0d0d0-0503-4000-8000-000000000002";
const PROBE_DELETE = "d0d0d0d0-0503-4000-8000-000000000003";

const PROBE_FORJADA = "d0d0d0d0-0503-4000-8000-000000000004";

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.conversation_notes where id in ('${NOTE_OF_B}', '${PROBE_UPDATE}', '${PROBE_DELETE}', '${PROBE_FORJADA}');
    insert into public.conversation_notes
      (id, organization_id, conversation_id, body, created_by_user_id, created_by_name)
      values
        ('${NOTE_OF_B}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'nota do B na conversa livre', '${GOV_AGENT_B}', 'B'),
        ('${PROBE_UPDATE}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'sonda update', '${GOV_AGENT_B}', 'B'),
        ('${PROBE_DELETE}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'sonda delete', '${GOV_AGENT_B}', 'B');
  `);
});

describe("0509 — edit and delete notes only the author or manager+", () => {
  it("the two agents SEE the free conversation (scenario control)", () => {
    const count = `select count(*) from public.conversation_notes where id = '${NOTE_OF_B}';`;
    expect(countAs(GOV_AGENT_A, count)).toBe(1);
    expect(countAs(GOV_AGENT_B, count)).toBe(1);
  });

  it("the agent who SEES the conversation but is NOT the author does NOT edit the note", () => {

    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.conversation_notes set body = 'hackeada' where id = '${NOTE_OF_B}'`,
      ),
    ).toBe(0);
  });

  it("the agent who SEES the conversation but is NOT the author DOES NOT delete the note", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `delete from public.conversation_notes where id = '${NOTE_OF_B}'`),
    ).toBe(0);
  });

  it("the AUTHOR edits his own note", () => {
    expect(
      writeCountAs(
        GOV_AGENT_B,
        `update public.conversation_notes set body = 'editada pelo autor' where id = '${PROBE_UPDATE}'`,
      ),
    ).toBe(1);
  });

  it("the AUTHOR deletes his own note", () => {
    expect(
      writeCountAs(GOV_AGENT_B, `delete from public.conversation_notes where id = '${PROBE_DELETE}'`),
    ).toBe(1);
  });

  it("VIEWER (below agent) never writes, even though he is an author", () => {

    expect(
      writeCountAs(
        GOV_VIEWER,
        `update public.conversation_notes set body = 'x' where id = '${NOTE_OF_B}'`,
      ),
    ).toBe(0);
  });

  it("the agent does NOT create a note on behalf of another", () => {

    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.conversation_notes
           (id, organization_id, conversation_id, body, created_by_user_id, created_by_name)
           values ('${PROBE_FORJADA}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'forjada', '${GOV_AGENT_B}', 'B')`,
      ),
    ).toBe(0);
  });

  it("the AUTHOR DOES NOT transfer authorship of the note to a colleague", () => {

    expect(
      writeCountAs(
        GOV_AGENT_B,
        `update public.conversation_notes set created_by_user_id = '${GOV_AGENT_A}' where id = '${PROBE_UPDATE}'`,
      ),
    ).toBe(0);
  });

  it("MANAGER+ edits colleague's note (which he sees)", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.conversation_notes set body = 'editada pelo manager' where id = '${NOTE_OF_B}'`,
      ),
    ).toBe(1);
  });

  it("MANAGER+ deletes a colleague's note (that he sees)", () => {

    expect(
      writeCountAs(GOV_MANAGER, `delete from public.conversation_notes where id = '${NOTE_OF_B}'`),
    ).toBe(1);
  });
});