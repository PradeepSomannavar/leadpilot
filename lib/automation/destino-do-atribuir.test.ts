import { describe, expect, it } from "vitest";

import {
  resolveAssignmentDestination,
  type ResolvedDestination,
} from "@/lib/automation/destino-do-atribuir";


const X = "11111111-1111-4111-8111-111111111111";
const Y = "22222222-2222-4222-8222-222222222222";
const FIXED = "33333333-3333-4333-8333-333333333333";

const WITH_ASSIGNEE = { id: "lead-1", owner_user_id: X, owner_kind: "user" };
const WITHOUT_ASSIGNEE = { id: "lead-1", owner_user_id: null, owner_kind: null };
const CONTACT_WITH_PORTFOLIO = { id: "contato-1", carteira_user_id: Y };
const CONTACT_WITHOUT_PORTFOLIO = { id: "contato-1", carteira_user_id: null };


const DESTINATIONS: Array<"responsavel_do_negocio" | "dono_da_carteira"> = [
  "responsavel_do_negocio",
  "dono_da_carteira",
];

const destinationWith = (fallback: unknown) => ({ modo: "destino", destinos: DESTINATIONS, fallback });
const FALLBACK_FIXED = { modo: "fixo", user_id: FIXED };
const FALLBACK_ROTATION = { modo: "rodizio", fila: [{ user_id: X, pausado: false }] };

const linksDiscarded = (resolved: ResolvedDestination) =>
  resolved.descartes.map((d) => `${d.elo}:${d.motivo}`);

describe("resolverDestinoDoAtribuir — destination chain (#3804)", () => {
  it("the deal assignee is the destination when the card has an owner", () => {
    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, destinationWith(FALLBACK_FIXED));

    expect(r).toEqual({ user_id: X, motivo: "responsavel_do_negocio", descartes: [] });
  });

  it("without a deal assignee, the contact portfolio owner receives with an explanation", () => {
    const r = resolveAssignmentDestination(WITHOUT_ASSIGNEE, CONTACT_WITH_PORTFOLIO, destinationWith(FALLBACK_FIXED));

    expect(r.user_id).toBe(Y);
    expect(r.motivo).toBe("dono_da_carteira");

    expect(linksDiscarded(r)).toEqual(["responsavel_do_negocio:ausente"]);
  });

  it("without either owner, uses the FIXED PERSON fallback", () => {
    const r = resolveAssignmentDestination(
      WITHOUT_ASSIGNEE,
      CONTACT_WITHOUT_PORTFOLIO,
      destinationWith(FALLBACK_FIXED),
    );

    expect(r.user_id).toBe(FIXED);
    expect(r.motivo).toBe("fallback_fixo");
    expect(linksDiscarded(r)).toEqual([
      "responsavel_do_negocio:ausente",
      "dono_da_carteira:ausente",
    ]);
  });

  it("without either owner, uses the ROUND-ROBIN fallback and lets the database choose", () => {
    const r = resolveAssignmentDestination(
      WITHOUT_ASSIGNEE,
      CONTACT_WITHOUT_PORTFOLIO,
      destinationWith(FALLBACK_ROTATION),
    );


    expect(r).toEqual({
      user_id: null,
      motivo: "fallback_rodizio",
      descartes: [
        { elo: "responsavel_do_negocio", motivo: "ausente" },
        { elo: "dono_da_carteira", motivo: "ausente" },
      ],
    });
  });

  it("numeric destination that is not a user ID does not crash: discarded with a reason and fallback", () => {
    const deal = { id: "lead-1", owner_user_id: 4321, owner_kind: "user" };
    const contact = { id: "contato-1", carteira_user_id: "sem-dono" };

    const r = resolveAssignmentDestination(deal, contact, destinationWith(FALLBACK_FIXED));

    expect(r.user_id).toBe(FIXED);
    expect(r.motivo).toBe("fallback_fixo");
    expect(linksDiscarded(r)).toEqual([
      "responsavel_do_negocio:id_invalido",
      "dono_da_carteira:id_invalido",
    ]);
  });

  it("a destination pointing to a nonexistent user rejected by the caller also uses fallback", () => {


    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITHOUT_PORTFOLIO, destinationWith(FALLBACK_FIXED), [
      X,
    ]);

    expect(r.user_id).toBe(FIXED);
    expect(r.motivo).toBe("fallback_fixo");
    expect(linksDiscarded(r)).toEqual([
      "responsavel_do_negocio:recusado",
      "dono_da_carteira:ausente",
    ]);
  });

  it("AI card owner (owner_kind 'agent') is not a human destination: the chain continues", () => {
    const deal = { id: "lead-1", owner_user_id: X, owner_kind: "agent" };

    const r = resolveAssignmentDestination(deal, CONTACT_WITH_PORTFOLIO, destinationWith(FALLBACK_FIXED));

    expect(r.user_id).toBe(Y);
    expect(r.motivo).toBe("dono_da_carteira");
    expect(linksDiscarded(r)).toEqual(["responsavel_do_negocio:ausente"]);
  });

  it("configuration ORDER determines chain order", () => {
    const inverted = {
      modo: "destino",
      destinos: ["dono_da_carteira", "responsavel_do_negocio"],
      fallback: FALLBACK_FIXED,
    };

    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, inverted);

    expect(r.user_id).toBe(Y);
    expect(r.motivo).toBe("dono_da_carteira");
  });

  it("incomplete configuration assigns nobody and explains why", () => {
    const withoutFallback = { modo: "destino", destinos: DESTINATIONS };

    const r = resolveAssignmentDestination(WITHOUT_ASSIGNEE, CONTACT_WITHOUT_PORTFOLIO, withoutFallback);

    expect(r).toEqual({
      user_id: null,
      motivo: "sem_destino",
      descartes: [
        { elo: "responsavel_do_negocio", motivo: "ausente" },
        { elo: "dono_da_carteira", motivo: "ausente" },
      ],
    });
  });

  it("malformed input (null deal/contact, unknown mode) returns sem_destino instead of crashing", () => {
    expect(resolveAssignmentDestination(null, null, { modo: "destino", destinos: DESTINATIONS })).toEqual({
      user_id: null,
      motivo: "sem_destino",
      descartes: [
        { elo: "responsavel_do_negocio", motivo: "ausente" },
        { elo: "dono_da_carteira", motivo: "ausente" },
      ],
    });
    expect(resolveAssignmentDestination(undefined, undefined, { modo: "outra-coisa" })).toEqual({
      user_id: null,
      motivo: "sem_destino",
      descartes: [],
    });
    expect(resolveAssignmentDestination(WITH_ASSIGNEE, null, null)).toEqual({
      user_id: null,
      motivo: "sem_destino",
      descartes: [{ elo: "pessoa_fixa", motivo: "ausente" }],
    });
  });
});

describe("resolverDestinoDoAtribuir — conversation link required by notice #3803", () => {
  const NOTICE_DESTINATIONS: Array<"responsavel_da_conversa" | "responsavel_do_negocio" | "dono_da_carteira"> = [
    "responsavel_da_conversa",
    "responsavel_do_negocio",
    "dono_da_carteira",
  ];
  const ofNotice = { modo: "destino", destinos: NOTICE_DESTINATIONS };
  const CONVERSATION_WITH_OWNER = { assigned_to_user_id: FIXED, assignee_kind: "human" };

  it("conversation assignee precedes deal and portfolio", () => {
    const r = resolveAssignmentDestination(
      WITH_ASSIGNEE,
      CONTACT_WITH_PORTFOLIO,
      ofNotice,
      [],
      CONVERSATION_WITH_OWNER,
    );

    expect(r.user_id).toBe(FIXED);
    expect(r.motivo).toBe("responsavel_da_conversa");
    expect(r.descartes).toEqual([]);
  });

  it("conversation without an owner: chain continues with discard reason `ausente`", () => {
    const r = resolveAssignmentDestination(
      WITH_ASSIGNEE,
      CONTACT_WITH_PORTFOLIO,
      ofNotice,
      [],
      { assigned_to_user_id: null, assignee_kind: "human" },
    );

    expect(r.user_id).toBe(X);
    expect(r.motivo).toBe("responsavel_do_negocio");
    expect(linksDiscarded(r)).toEqual(["responsavel_da_conversa:ausente"]);
  });

  it("AI-assigned conversation (`assignee_kind = 'agent'`) is not human: discarded as absent", () => {
    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, ofNotice, [], {
      assigned_to_user_id: FIXED,
      assignee_kind: "agent",
    });

    expect(r.motivo).toBe("responsavel_do_negocio");
    expect(linksDiscarded(r)).toEqual(["responsavel_da_conversa:ausente"]);
  });

  it("the twentieth link still works when no conversation is passed by the #3804 caller", () => {

    const withoutConversation = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, ofNotice);
    expect(withoutConversation.motivo).toBe("responsavel_do_negocio");
    expect(linksDiscarded(withoutConversation)).toEqual(["responsavel_da_conversa:ausente"]);
  });
});

describe("resolverDestinoDoAtribuir — existing modes remain unchanged", () => {
  it("fixed person: the ID chosen in the rule, reason 'fixo'", () => {
    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, {
      user_id: FIXED,
      contato: true,
    });

    expect(r).toEqual({ user_id: FIXED, motivo: "fixo", descartes: [] });
  });

  it("rotation: the database chooses, so resolution selects nobody", () => {
    const r = resolveAssignmentDestination(WITH_ASSIGNEE, CONTACT_WITH_PORTFOLIO, {
      modo: "rodizio",
      fila: [{ user_id: X, pausado: false }],
    });

    expect(r).toEqual({ user_id: null, motivo: "rodizio", descartes: [] });
  });
});
