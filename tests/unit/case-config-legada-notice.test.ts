import { describe, expect, it } from "vitest";

import {
  noticeDestinationMode,
  resolveNoticeDestination,
} from "@/lib/escalation/notice-destination";


const ROW_OLD = {
  organization_id: "00000000-0000-4000-8000-000000000001",
  channel_session_id: "00000000-0000-4000-8000-000000000002",
  telefone_destino: "+5531988887777",
  rotulo: "Plantão",
  destino_jid: null,
  ligado: true,
  resposta_whatsapp_habilitada: true,
};

const RESPONSIBLE = "44444444-4444-4444-8444-444444444444";

describe("WarningDestinationmode — missing value is `fixo`, never a new mode", () => {
  it("row without column: fixed", () => {
    expect(noticeDestinationMode(ROW_OLD)).toBe("fixo");
  });

  it("`fixo` recorded: fixed", () => {
    expect(noticeDestinationMode({ destino_modo: "fixo" })).toBe("fixo");
  });

  it("`responsavel` recorded: responsible", () => {
    expect(noticeDestinationMode({ destino_modo: "responsavel" })).toBe("responsavel");
  });

  it("garbage (future version, crooked field): returns to fixed instead of bursting", () => {
    for (const lixo of ["RESPONSAVEL", "responsável", "", 0, null, undefined, {}]) {
      expect(noticeDestinationMode({ destino_modo: lixo })).toBe("fixo");
    }
  });

  it("missing configuration (organization without warning): fixed, not launching", () => {
    expect(noticeDestinationMode(null)).toBe("fixo");
    expect(noticeDestinationMode(undefined)).toBe("fixo");
  });
});

describe("old config with fixed number is still accepted", () => {
  it("resolves to the SAME number, without reformatting", () => {
    const r = resolveNoticeDestination({
      config: ROW_OLD,
      conversa: { assigned_to_user_id: RESPONSIBLE, assignee_kind: "human" },
      negocio: { owner_user_id: RESPONSIBLE, owner_kind: "human" },
      contato: { carteira_user_id: RESPONSIBLE },
      whatsapps: new Map([[RESPONSIBLE, "+5531988889999"]]),
    });
    expect(r).toEqual({
      telefone: "+5531988887777",
      origem: "numero_da_empresa",
      user_id: null,
      descartes: [],
    });
  });

  it("does not search responsible when the mode is fixed — not even with the entire string filled", () => {
    const r = resolveNoticeDestination({
      config: { ...ROW_OLD, destino_modo: "fixo" },
      conversa: { assigned_to_user_id: RESPONSIBLE, assignee_kind: "human" },
      negocio: { owner_user_id: RESPONSIBLE, owner_kind: "human" },
      contato: { carteira_user_id: RESPONSIBLE },
      whatsapps: new Map([[RESPONSIBLE, "+5531988889999"]]),
    });
    expect(r.telefone).toBe(ROW_OLD.telefone_destino);
    expect(r.user_id).toBeNull();
    expect(r.descartes).toEqual([]);
  });

  it("the columns that the old line already had (`rotulo`, `destino_jid`, `ligado`) do not change the decision", () => {
    const r = resolveNoticeDestination({
      config: { ...ROW_OLD, destino_jid: "5531988887777@s.whatsapp.net", ligado: false },
      conversa: null,
      negocio: null,
      contato: null,
      whatsapps: new Map(),
    });
    expect(r.telefone).toBe("+5531988887777");
    expect(r.origem).toBe("numero_da_empresa");
  });

  it("the new mode, in the SAME line, uses the company number only as the last link", () => {
    const r = resolveNoticeDestination({
      config: { ...ROW_OLD, destino_modo: "responsavel" },
      conversa: { assigned_to_user_id: RESPONSIBLE, assignee_kind: "human" },
      negocio: null,
      contato: null,
      whatsapps: new Map([[RESPONSIBLE, "+5531988889999"]]),
    });
    expect(r.telefone).toBe("+5531988889999");
    expect(r.origem).toBe("responsavel_da_conversa");
  });
});
