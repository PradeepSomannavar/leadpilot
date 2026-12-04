import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  lerEstadoDoComandoViaSupabase,
  lerOpcaoDaInscricaoViaSupabase,
  liberaEnvioComODonoViaSupabase,
  opcaoLiberaEnvio,
  type EstadoDoComando,
} from "./envio-com-o-dono";

const ORG = "org-1";
const CONTACT = "contato-1";
const ENROLLMENT = "enr-1";

type Rows = {
  pointer?: { send_when_assigned?: boolean | null } | null;
  contato?: Record<string, unknown> | null;
  conversas?: Record<string, unknown>[];
  falha?: string;
};


function admin(rows: Rows) {
  const make = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: () => {
        if (rows.falha) return Promise.resolve({ data: null, error: { message: rows.falha } });
        if (table === "followup_enrollments") {
          return Promise.resolve({ data: { pointer_id: "ptr-1" }, error: null });
        }
        if (table === "followup_flow_pointers") {
          return Promise.resolve({ data: rows.pointer ?? null, error: null });
        }
        if (table === "contacts") return Promise.resolve({ data: rows.contato ?? null, error: null });
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve: (v: unknown) => unknown) => {
        if (rows.falha) return Promise.resolve({ data: null, error: { message: rows.falha } }).then(resolve);
        if (table === "conversations") {
          return Promise.resolve({ data: rows.conversas ?? [], error: null }).then(resolve);
        }
        return Promise.resolve({ data: null, error: null }).then(resolve);
      },
    };
    return chain;
  };
  return { from: (t: string) => make(t) } as unknown as Pick<SupabaseClient, "from">;
}

const contactCommon = {
  force_human: false,
  ai_opt_out: false,
  is_blocked: false,
  tags: [] as string[],
  organizations: { settings: { crm: { internal_contact_tags: ["equipe"] } } },
};

const conversationWithOwner = {
  assigned_to_user_id: "user-1",
  bot_silenced_until: "infinity",
  status: "open",
};

const state = (p: Partial<EstadoDoComando>): EstadoDoComando => ({
  contatoVetado: false,
  conversaComDono: true,
  conversaSilenciadaSemDono: false,
  ...p,
});

describe("opcaoLiberaEnvio — pure rule", () => {
  it("disabled override never releases even owned conversations", () => {
    expect(opcaoLiberaEnvio(false, state({}))).toBe(false);
  });

  it("enabled override with ownership and no other veto releases", () => {
    expect(opcaoLiberaEnvio(true, state({}))).toBe(true);
  });

  it("enabled override cannot bypass CONTACT vetoes", () => {
    expect(opcaoLiberaEnvio(true, state({ contatoVetado: true }))).toBe(false);
  });

  it("enabled override cannot bypass OWNERLESS silence", () => {
    expect(opcaoLiberaEnvio(true, state({ conversaSilenciadaSemDono: true }))).toBe(false);
  });

  it("enabled override without owned conversations does not release", () => {
    expect(opcaoLiberaEnvio(true, state({ conversaComDono: false }))).toBe(false);
  });

  it("unreadable missing-contact state fails closed", () => {
    expect(opcaoLiberaEnvio(true, null)).toBe(false);
  });
});

describe("lerOpcaoDaInscricaoViaSupabase", () => {
  it("reads enrollment flow column", async () => {
    await expect(
      lerOpcaoDaInscricaoViaSupabase(admin({ pointer: { send_when_assigned: true } }), {
        organizationId: ORG,
        enrollmentId: ENROLLMENT,
      }),
    ).resolves.toBe(true);
    await expect(
      lerOpcaoDaInscricaoViaSupabase(admin({ pointer: { send_when_assigned: false } }), {
        organizationId: ORG,
        enrollmentId: ENROLLMENT,
      }),
    ).resolves.toBe(false);
  });

  it("legacy null/absent columns default disabled", async () => {
    await expect(
      lerOpcaoDaInscricaoViaSupabase(admin({ pointer: {} }), {
        organizationId: ORG,
        enrollmentId: ENROLLMENT,
      }),
    ).resolves.toBe(false);
  });

  it("no enrollment payload defaults disabled without database queries", async () => {
    await expect(
      lerOpcaoDaInscricaoViaSupabase(admin({}), { organizationId: ORG, enrollmentId: null }),
    ).resolves.toBe(false);
  });

  it("read failures propagate; shortcut treats failure as no release", async () => {
    await expect(
      lerOpcaoDaInscricaoViaSupabase(admin({ falha: "offline" }), {
        organizationId: ORG,
        enrollmentId: ENROLLMENT,
      }),
    ).rejects.toThrow(/offline/);
  });
});

describe("lerEstadoDoComandoViaSupabase", () => {
  it("open owned conversations yield conversaComDono", async () => {
    const e = await lerEstadoDoComandoViaSupabase(
      admin({ contato: contactCommon, conversas: [conversationWithOwner] }),
      { organizationId: ORG, contactId: CONTACT },
    );
    expect(e).toEqual({
      contatoVetado: false,
      conversaComDono: true,
      conversaSilenciadaSemDono: false,
    });
  });

  it("CLOSED owned conversations are not live ownership", async () => {
    const e = await lerEstadoDoComandoViaSupabase(
      admin({
        contato: contactCommon,
        conversas: [{ ...conversationWithOwner, status: "closed" }],
      }),
      { organizationId: ORG, contactId: CONTACT },
    );
    expect(e?.conversaComDono).toBe(false);
  });

  it("ownerless 5-minute silence means typing, not ownership", async () => {
    const e = await lerEstadoDoComandoViaSupabase(
      admin({
        contato: contactCommon,
        conversas: [
          conversationWithOwner,
          {
            assigned_to_user_id: null,
            bot_silenced_until: new Date(Date.now() + 5 * 60_000).toISOString(),
            status: "open",
          },
        ],
      }),
      { organizationId: ORG, contactId: CONTACT },
    );
    expect(e).toMatchObject({ conversaComDono: true, conversaSilenciadaSemDono: true });
  });

  it("expired ownerless silence does not count", async () => {
    const e = await lerEstadoDoComandoViaSupabase(
      admin({
        contato: contactCommon,
        conversas: [
          conversationWithOwner,
          {
            assigned_to_user_id: null,
            bot_silenced_until: new Date(Date.now() - 60_000).toISOString(),
            status: "open",
          },
        ],
      }),
      { organizationId: ORG, contactId: CONTACT },
    );
    expect(e?.conversaSilenciadaSemDono).toBe(false);
  });

  it.each([
    ["force_human", { ...contactCommon, force_human: true }],
    ["ai_opt_out", { ...contactCommon, ai_opt_out: true }],
    ["is_blocked", { ...contactCommon, is_blocked: true }],
    ["etiqueta interna", { ...contactCommon, tags: ["EQUIPE"] }],
  ])("%s vetoes contact regardless of override", async (_name, contact) => {
    const e = await lerEstadoDoComandoViaSupabase(admin({ contato: contact, conversas: [conversationWithOwner] }), {
      organizationId: ORG,
      contactId: CONTACT,
    });
    expect(e?.contatoVetado).toBe(true);
  });

  it("absent contact returns null, fail-closed", async () => {
    await expect(
      lerEstadoDoComandoViaSupabase(admin({ contato: null }), {
        organizationId: ORG,
        contactId: CONTACT,
      }),
    ).resolves.toBeNull();
  });
});

describe("liberaEnvioComODonoViaSupabase", () => {
  const args = { organizationId: ORG, contactId: CONTACT, enrollmentId: ENROLLMENT };

  it("enabled override plus ownership releases", async () => {
    await expect(
      liberaEnvioComODonoViaSupabase(
        admin({ pointer: { send_when_assigned: true }, contato: contactCommon, conversas: [conversationWithOwner] }),
        args,
      ),
    ).resolves.toBe(true);
  });

  it("disabled override plus ownership does NOT release", async () => {
    await expect(
      liberaEnvioComODonoViaSupabase(
        admin({ pointer: { send_when_assigned: false }, contato: contactCommon, conversas: [conversationWithOwner] }),
        args,
      ),
    ).resolves.toBe(false);
  });

  it("enabled override never bypasses force_human", async () => {
    await expect(
      liberaEnvioComODonoViaSupabase(
        admin({
          pointer: { send_when_assigned: true },
          contato: { ...contactCommon, force_human: true },
          conversas: [conversationWithOwner],
        }),
        args,
      ),
    ).resolves.toBe(false);
  });

  it("enabled override never bypasses blocked contacts", async () => {
    await expect(
      liberaEnvioComODonoViaSupabase(
        admin({
          pointer: { send_when_assigned: true },
          contato: { ...contactCommon, is_blocked: true },
          conversas: [conversationWithOwner],
        }),
        args,
      ),
    ).resolves.toBe(false);
  });

  it("enabled override never bypasses ownerless silence", async () => {
    await expect(
      liberaEnvioComODonoViaSupabase(
        admin({
          pointer: { send_when_assigned: true },
          contato: contactCommon,
          conversas: [
            conversationWithOwner,
            {
              assigned_to_user_id: null,
              bot_silenced_until: "infinity",
              status: "open",
            },
          ],
        }),
        args,
      ),
    ).resolves.toBe(false);
  });
});
