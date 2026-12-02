import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendNotification, deletados: deleted } = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  deletados: [] as Array<Array<[string, unknown]>>,
}));

vi.mock("web-push", () => ({ setVapidDetails: vi.fn(), sendNotification }));
vi.mock("./vapid", () => ({
  vapidPronto: () => true,
  vapidPublica: () => "pub",
  vapidSubject: async () => "mailto:x@example.com",
}));
vi.mock("@/lib/env", () => ({ env: { VAPID_PRIVATE_KEY: "priv" } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";

import {
  enviarPushAoUsuario,
  enviarPushAQuemVeAConversa,
  enviarPushDaEtapaAQuemVeONegocio,
  enviarPushDaOrg,
} from "./web_push";

type Enrollment = { id: string; user_id: string; endpoint: string; organization_id?: string; tipos_calados?: string[] };
type Member = { user_id: string; role: string; revoked_at: string | null; organization_id?: string };

const ALL_ACTIVE: Member[] = ["u-ana", "u-admin", "u-bruno", "u-carla"].map((user_id) => ({
  user_id,
  role: "agent",
  revoked_at: null,
}));

const ORG_DEFAULT = { data: { settings: {}, locale: "pt-BR" }, error: null };

function adminFake(opts: {

  visiveis?: Array<Enrollment & { ampla?: boolean }>;
  inscricoes?: Enrollment[];
  membros?: Member[];
  erroRpc?: { message: string } | null;
  erroMembros?: { message: string } | null;
  org?: { data: unknown; error: { message: string } | null };
}) {
  const calls: Array<[string, unknown]> = [];
  const tablesRead: string[] = [];
  const filtersOfList: Array<[string, unknown]> = [];
  const tables: Record<string, Array<Record<string, unknown>>> = {
    push_subscriptions: (opts.inscricoes ?? opts.visiveis ?? []).map((l) => ({
      organization_id: "org-1",
      p256dh: "k",
      auth: "a",
      tipos_calados: [],
      ...l,
    })),
    user_organizations: (opts.membros ?? ALL_ACTIVE).map((m) => ({ organization_id: "org-1", ...m })),
  };
  const admin = {
    rpc: async (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return opts.erroRpc
        ? { data: null, error: opts.erroRpc }
        : { data: (opts.visiveis ?? []).map((l) => ({ ...l, p256dh: "k", auth: "a" })), error: null };
    },
    from: (table: string) => {
      tablesRead.push(table);
      if (table === "organizations") {
        const o = { select: () => o, eq: () => o, maybeSingle: async () => opts.org ?? ORG_DEFAULT };
        return o;
      }
      const filters: Array<[string, unknown]> = [];
      let insideOf: [string, readonly unknown[]] | null = null;
      let deleting = false;
      const q = {
        select: () => q,
        delete: () => {
          deleting = true;
          return q;
        },
        eq: (c: string, v: unknown) => {
          filters.push([c, v]);
          return q;
        },
        is: (c: string, v: unknown) => {
          filters.push([c, v]);
          return q;
        },
        in: (c: string, v: readonly unknown[]) => {
          insideOf = [c, v];
          return q;
        },
        contains: (c: string, v: unknown) => {
          filters.push([`contains:${c}`, v]);
          return q;
        },
        then: (resolve: (r: unknown) => void) => {
          if (deleting) {
            deleted.push(filters);
            return resolve({ error: null });
          }
          if (table === "push_subscriptions") filtersOfList.push(...filters);
          if (table === "user_organizations" && opts.erroMembros) {
            return resolve({ data: null, error: opts.erroMembros });
          }
          const rows = (tables[table] ?? [])
            .filter((l) =>
              filters.every(([c, v]) =>
                c.startsWith("contains:")
                  ? (v as unknown[]).every((x) => (l[c.slice("contains:".length)] as unknown[] | undefined)?.includes(x))
                  : l[c] === v,
              ),
            )
            .filter((l) => !insideOf || insideOf[1].includes(l[insideOf[0]]));
          return resolve({ data: rows, error: null });
        },
      };
      return q;
    },
  };
  return { admin, chamadas: calls, tabelasLidas: tablesRead, filtrosDaLista: filtersOfList };
}

const payload = { title: "t", body: "b" } as never;
const sent = () => sendNotification.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);

beforeEach(() => {
  sendNotification.mockReset();
  sendNotification.mockResolvedValue(undefined);
  deleted.length = 0;
});

describe("the push continues the vínculo of quem recebe", () => {
  const enrollments: Enrollment[] = [
    { id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/ana" },
    { id: "s2", user_id: "u-bruno", endpoint: "https://fcm.googleapis.com/fcm/send/bruno" },
  ];

  it("envio of the organizaçãthe: só às inscrições of quem tem vínculo ativo nela", async () => {
    const { admin } = adminFake({
      inscricoes: enrollments,
      membros: [
        { user_id: "u-ana", role: "agent", revoked_at: null },
        { user_id: "u-bruno", role: "agent", revoked_at: "2026-10-01T00:00:00Z" },
      ],
    });
    const r = await enviarPushDaOrg("org-1", payload, {}, admin as never);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/ana"]);
  });

  it("vínculo in OUTRA organizaçãthe nãthe conta", async () => {
    const { admin } = adminFake({
      inscricoes: enrollments,
      membros: [{ user_id: "u-bruno", role: "admin", revoked_at: null, organization_id: "org-2" }],
    });
    const r = await enviarPushDaOrg("org-1", payload, {}, admin as never);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("envio the the pessoa: without vínculo ativo, nada leaves", async () => {
    const { admin } = adminFake({
      inscricoes: enrollments,
      membros: [{ user_id: "u-bruno", role: "agent", revoked_at: "2026-10-01T00:00:00Z" }],
    });
    vi.mocked(createAdminClient).mockReturnValue(admin as never);
    const r = await enviarPushAoUsuario("org-1", "u-bruno", payload);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("envio the the pessoa: with vínculo ativo, só the inscrições dela", async () => {
    const { admin } = adminFake({ inscricoes: enrollments });
    vi.mocked(createAdminClient).mockReturnValue(admin as never);
    const r = await enviarPushAoUsuario("org-1", "u-bruno", payload);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/bruno"]);
  });

  it("envio the the lista of pessoas: só the inscrições delas", async () => {
    const { admin } = adminFake({ inscricoes: enrollments });
    vi.mocked(createAdminClient).mockReturnValue(admin as never);
    const r = await enviarPushDaOrg("org-1", payload, { soUsuarios: ["u-bruno", "u-ana"] });
    expect(r).toEqual({ sent: 2, gone: 0 });
    expect(sent().sort()).toEqual(
      enrollments.filter((i) => ["u-bruno", "u-ana"].includes(i.user_id)).map((i) => i.endpoint).sort(),
    );
  });

  it("conversation: quem the database returns how capaz of ver, mas without vínculo ativo, nãthe recebe", async () => {
    const { admin } = adminFake({
      visiveis: enrollments,
      membros: [{ user_id: "u-ana", role: "agent", revoked_at: null }],
    });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, undefined, admin as never);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/ana"]);
  });

  it("with role mínimo, só quem the alcançthe recebe (role unknown nãthe alcançthe)", async () => {
    const { admin } = adminFake({
      inscricoes: [
        { id: "s1", user_id: "u-viewer", endpoint: "https://fcm.googleapis.com/fcm/send/viewer" },
        { id: "s2", user_id: "u-agent", endpoint: "https://fcm.googleapis.com/fcm/send/agent" },
        { id: "s3", user_id: "u-admin", endpoint: "https://fcm.googleapis.com/fcm/send/admin" },
        { id: "s4", user_id: "u-x", endpoint: "https://fcm.googleapis.com/fcm/send/x" },
      ],
      membros: [
        { user_id: "u-viewer", role: "viewer", revoked_at: null },
        { user_id: "u-agent", role: "agent", revoked_at: null },
        { user_id: "u-admin", role: "admin", revoked_at: null },
        { user_id: "u-x", role: "dono", revoked_at: null },
      ],
    });
    const r = await enviarPushDaOrg("org-1", payload, { papelMinimo: "agent" }, admin as never);
    expect(r).toEqual({ sent: 2, gone: 0 });
    expect(sent().sort()).toEqual(["https://fcm.googleapis.com/fcm/send/admin", "https://fcm.googleapis.com/fcm/send/agent"]);
  });

  it("só leaves for serviçthe of push conhecido, same with the inscriçãthe já gravada", async () => {
    const { admin } = adminFake({
      inscricoes: [
        { id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/ana" },
        { id: "s2", user_id: "u-ana", endpoint: "https://exemplo.invalid/ana" },
        { id: "s3", user_id: "u-bruno", endpoint: "https://fcm.googleapis.com:8443/fcm/send/bruno" },
      ],
    });
    const r = await enviarPushDaOrg("org-1", payload, {}, admin as never);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/ana"]);
  });

  it("failure to the read the vínculos → ninguém recebe", async () => {
    const { admin } = adminFake({ inscricoes: enrollments, erroMembros: { message: "banco fora" } });
    const r = await enviarPushDaOrg("org-1", payload, {}, admin as never);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe("enviarPushAQuemVeAConversa", () => {
  it("pergunta to the database quem vê the conversation of the EVENTO and envia só the essas inscrições", async () => {
    const { admin, chamadas: calls } = adminFake({
      visiveis: [
        { id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/1" },
        { id: "s2", user_id: "u-admin", endpoint: "https://fcm.googleapis.com/fcm/send/2" },
      ],
    });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, undefined, admin as never);
    expect(r).toEqual({ sent: 2, gone: 0 });
    expect(calls).toEqual([
      ["fn_push_inscricoes_que_veem_a_conversa", { p_org: "org-1", p_conversation: "conv-1" }],
    ]);
  });

  it("the lista of quem deve ser avisado só estreita: quem nãthe pode ver nãthe enters by ela", async () => {
    const { admin } = adminFake({ visiveis: [{ id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/ana" }] });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, ["u-ana", "u-bruno"], admin as never);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/ana"]);
  });

  it("quem pode ver mas nãthe está in the lista decidida nãthe recebe", async () => {
    const { admin } = adminFake({
      visiveis: [
        { id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/ana" },
        { id: "s2", user_id: "u-carla", endpoint: "https://fcm.googleapis.com/fcm/send/carla" },
      ],
    });
    await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, ["u-ana"], admin as never);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("inscriçãthe morta (410) é apagada, with the organizaçãthe in the filtro", async () => {
    sendNotification.mockReset();
    sendNotification.mockRejectedValueOnce({ statusCode: 410 }).mockResolvedValueOnce(undefined);
    const { admin } = adminFake({
      visiveis: [
        { id: "morta", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/1" },
        { id: "viva", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/2" },
      ],
    });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, undefined, admin as never);
    expect(r).toEqual({ sent: 1, gone: 1 });
    expect(deleted).toEqual([[["id", "morta"], ["organization_id", "org-1"]]]);
  });

  it("lista decidida vazia nãthe consulta nem envia nada", async () => {
    const { admin, chamadas: calls } = adminFake({ visiveis: [{ id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/1" }] });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, [], admin as never);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(calls).toEqual([]);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("failure to the perguntar quem vê → ninguém recebe", async () => {
    const { admin } = adminFake({ erroRpc: { message: "banco fora" } });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", payload, undefined, admin as never);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });
});


describe("enviarPushDaEtapaAQuemVeONegocio", () => {
  const FIXED = "Negócio entrou em «Pago»";
  const WITH_VALUE = `${FIXED} · R$ 1.250,00`;
  const texts = {
    ampla: { title: WITH_VALUE, body: "Hoje nesta etapa: 2 (R$ 1.500,00)", corpoSemPrevia: FIXED, tag: "aviso:i1", href: "/app/pipelines/p1?lead=l1" },
    daCarteira: { title: WITH_VALUE, body: FIXED, corpoSemPrevia: FIXED, tag: "aviso:i1", href: "/app/pipelines/p1?lead=l1" },
    semValor: { title: FIXED, body: FIXED, corpoSemPrevia: FIXED, tag: "aviso:i1", href: "/app/pipelines/p1?lead=l1" },
  };
  const MED = "https://fcm.googleapis.com/fcm/send/med";
  const OWNER = "https://fcm.googleapis.com/fcm/send/dono";
  const OTHER = "https://fcm.googleapis.com/fcm/send/alheio";
  // Os três têm vínculo ativo na organização (TODOS_ATIVOS, papel `agent`): o

  const ENROLLMENTS: Enrollment[] = [
    { id: "s-med", user_id: "u-admin", endpoint: MED },
    { id: "s-dono", user_id: "u-bruno", endpoint: OWNER },
    { id: "s-alheio", user_id: "u-ana", endpoint: OTHER },
  ];


  function byEndpoint(): Record<string, Record<string, unknown>> {
    return Object.fromEntries(
      sendNotification.mock.calls.map((c) => [
        (c[0] as { endpoint: string }).endpoint,
        JSON.parse(c[1] as string) as Record<string, unknown>,
      ]),
    );
  }

  it("the valor vai the quem VÊ the negócio; quem nãthe vê recebe the mesma frase of before", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin, chamadas: calls, filtrosDaLista: filtersOfList } = adminFake({
      inscricoes: ENROLLMENTS,
      visiveis: [
        { id: "s-med", user_id: "u-admin", endpoint: MED, ampla: true },
        { id: "s-dono", user_id: "u-bruno", endpoint: OWNER, ampla: false },
      ],
      org: withOption("nome_e_previa"),
    });
    const r = await enviarPushDaEtapaAQuemVeONegocio("org-1", "l1", texts, "agent", admin as never);
    expect(r).toEqual({ sent: 3, gone: 0 });
    expect(calls).toEqual([["fn_push_inscricoes_que_veem_o_negocio", { p_org: "org-1", p_lead: "l1" }]]);
    // Service role: a organização vai junto na leitura das inscrições.
    expect(filtersOfList).toContainEqual(["organization_id", "org-1"]);

    const arrived = byEndpoint();
    expect(arrived[MED]).toMatchObject({ title: WITH_VALUE, body: "Hoje nesta etapa: 2 (R$ 1.500,00)" });
    expect(arrived[OWNER]).toMatchObject({ title: WITH_VALUE, body: FIXED });
    expect(arrived[OTHER]).toMatchObject({ title: FIXED, body: FIXED });
    // A carteira alheia não vaza para quem não vê o negócio.
    expect(JSON.stringify(arrived[OTHER])).not.toContain("R$");
  });

  it("quem vê, mas nãthe alcançthe the role mínimo, continues fora (the régua nãthe alarga the audiência)", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin } = adminFake({
      inscricoes: ENROLLMENTS,
      membros: ENROLLMENTS.map((i) => ({ user_id: i.user_id, role: "agent", revoked_at: null })),
      visiveis: [
        { id: "s-med", user_id: "u-admin", endpoint: MED, ampla: true },
        { id: "s-dono", user_id: "u-bruno", endpoint: OWNER, ampla: false },
      ],
      org: withOption("nome_e_previa"),
    });
    const r = await enviarPushDaEtapaAQuemVeONegocio("org-1", "l1", texts, "manager", admin as never);
    expect(r).toEqual({ sent: 0, gone: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("failure to the perguntar quem vê: the frase fixa for all, valor for ninguém", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin } = adminFake({ inscricoes: ENROLLMENTS, erroRpc: { message: "banco fora" }, org: withOption("nome_e_previa") });
    const r = await enviarPushDaEtapaAQuemVeONegocio("org-1", "l1", texts, "agent", admin as never);
    expect(r).toEqual({ sent: 3, gone: 0 });
    const arrived = byEndpoint();
    for (const endpoint of [MED, OWNER, OTHER]) expect(arrived[endpoint]).toMatchObject({ title: FIXED, body: FIXED });
    expect(JSON.stringify(arrived)).not.toContain("R$");
  });
});


function sentLocal(i = 0): Record<string, unknown> {
  return JSON.parse(sendNotification.mock.calls[i]![1] as string) as Record<string, unknown>;
}

const ofCustomer = {
  title: "Ana",
  body: "texto do cliente",
  icon: "https://avatar",
  corpoSemPrevia: "New message",
  tag: "msg:c1",
  href: "/app/inbox?id=c1",
};

const ONE: Enrollment[] = [{ id: "s1", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/1" }];

const withOption = (value: string) => ({
  data: { settings: { notificacoes: { conteudo_na_tela_bloqueada: value } }, locale: "pt-BR" },
  error: null,
});

const entries = [
  [
    "enviarPushDaOrg",
    (admin: unknown) => enviarPushDaOrg("org-1", ofCustomer, {}, admin as never),
  ],
  [
    "enviarPushAoUsuario",
    (admin: unknown) => {
      vi.mocked(createAdminClient).mockReturnValue(admin as never);
      return enviarPushAoUsuario("org-1", "u-ana", ofCustomer);
    },
  ],
  [
    "enviarPushAQuemVeAConversa",
    (admin: unknown) => enviarPushAQuemVeAConversa("org-1", "conv-1", ofCustomer, undefined, admin as never),
  ],
] as const;

describe.each(entries)("o funil da tela bloqueada — %s", (_name, send) => {
  it("modo oculto: without corpo, without ícone, título neutro, and the corpo without prévia NEVER leaves", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin } = adminFake({ inscricoes: ONE, visiveis: ONE, org: withOption("oculto") });
    await send(admin);
    const output = sentLocal();
    expect(output.body).toBe("");
    expect(output.title).toBe("New alert");
    expect(output).not.toHaveProperty("icon");
    expect(output).not.toHaveProperty("corpoSemPrevia");
    expect(output).toMatchObject({ tag: "msg:c1", href: "/app/inbox?id=c1" });
  });

  it("modo name: the corpo é the declarado without prévia and the ícone stays", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin } = adminFake({ inscricoes: ONE, visiveis: ONE, org: withOption("nome") });
    await send(admin);
    expect(sentLocal()).toStrictEqual({
      title: "Ana",
      body: "New message",
      icon: "https://avatar",
      tag: "msg:c1",
      href: "/app/inbox?id=c1",
    });
  });

  it("reading of the opçãthe failure → leaves in the modo oculto", async () => {
    sendNotification.mockResolvedValue(undefined);
    const { admin } = adminFake({ inscricoes: ONE, visiveis: ONE, org: { data: null, error: { message: "fora" } } });
    await send(admin);
    expect(sentLocal()).toMatchObject({ title: "New alert", body: "" });
  });

  it("without inscriçãthe none nãthe lê the opçãthe of the company", async () => {
    const { admin, tabelasLidas: tablesRead } = adminFake({});
    expect(await send(admin)).toEqual({ sent: 0, gone: 0 });
    expect(tablesRead).not.toContain("organizations");
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe("the listas of inscriçãthe", () => {
  it("of the organizaçãthe filtra by the organizaçãthe; of the usuário, by organizaçãthe and usuário", async () => {
    sendNotification.mockResolvedValue(undefined);
    const org = adminFake({ inscricoes: ONE });
    await enviarPushDaOrg("org-1", ofCustomer, {}, org.admin as never);
    expect(org.filtrosDaLista).toEqual([["organization_id", "org-1"]]);

    const user = adminFake({ inscricoes: ONE });
    vi.mocked(createAdminClient).mockReturnValue(user.admin as never);
    await enviarPushAoUsuario("org-1", "u-ana", ofCustomer);
    expect(user.filtrosDaLista).toEqual([
      ["organization_id", "org-1"],
      ["user_id", "u-ana"],
    ]);
  });
});

describe("the aparelho escolhe the tipos of aviso (push_subscriptions.tipos_calados)", () => {


  const enrollments: Enrollment[] = [
    { id: "s1", user_id: "u-ana", endpoint: "https://web.push.apple.com/celular", tipos_calados: ["message", "handoff"] },
    { id: "s2", user_id: "u-ana", endpoint: "https://fcm.googleapis.com/fcm/send/computador" },
  ];

  it("aviso of the tipo calado nãthe vai to the aparelho that the calou, and vai to the outro", async () => {
    const { admin } = adminFake({ visiveis: enrollments });
    const r = await enviarPushAQuemVeAConversa("org-1", "conv-1", { title: "t", body: "b", tipo: "message" }, undefined, admin as never);
    expect(r).toEqual({ sent: 1, gone: 0 });
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/computador"]);
  });

  it("tipo that the aparelho NÃthe calou chega aos dois (controle)", async () => {
    const { admin } = adminFake({ inscricoes: enrollments });
    const r = await enviarPushDaOrg("org-1", { title: "t", body: "b", tipo: "lead_assigned" }, { soUsuario: "u-ana" }, admin as never);
    expect(r).toEqual({ sent: 2, gone: 0 });
  });

  it("aviso without tipo (without saldo, proposta for revisar) chega sempre, and nem consulta the calados", async () => {
    const { admin, filtrosDaLista: filtersOfList } = adminFake({ inscricoes: enrollments });
    const r = await enviarPushDaOrg("org-1", { title: "t", body: "b" }, {}, admin as never);
    expect(r).toEqual({ sent: 2, gone: 0 });
    expect(filtersOfList.some(([c]) => c.startsWith("contains:"))).toBe(false);
  });

  it("the consulta of the calados filtra the organizaçãthe of the envio", async () => {
    const { admin, filtrosDaLista: filtersOfList } = adminFake({ inscricoes: enrollments });
    await enviarPushDaOrg("org-1", { title: "t", body: "b", tipo: "handoff" }, {}, admin as never);
    expect(filtersOfList).toContainEqual(["contains:tipos_calados", ["handoff"]]);
    expect(filtersOfList.filter(([c]) => c === "organization_id").every(([, v]) => v === "org-1")).toBe(true);
    expect(sent()).toEqual(["https://fcm.googleapis.com/fcm/send/computador"]);
  });
});
