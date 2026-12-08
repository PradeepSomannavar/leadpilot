import { createHash } from "node:crypto";

import { type Context, requireValue } from "../semear-demonstracao";

const ORIGIN = "https://catalogo.guiasdeclinica.com.br";
const EDITOR = "guias-clinica";
const HOST_API = { min: 1, max: 2 };
const DEFAULT = { density: "comfortable", show_description: true } as const;

type Text = { "pt-BR": string };
const pt = (s: string): Text => ({ "pt-BR": s });

type Card = {
  id: string;
  title: Text;
  description: Text;
  icon: "ListChecks" | "BookOpen" | "Lightbulb";
  blocks: Array<{ heading: Text; body: Text }>;
  action: { label: Text; capability: string };
};
type Package = {
  name: string;
  version: string;
  permissions: string[];
  display: { title: Text; summary: Text; category: "productivity" | "sales" | "service"; icon: Card["icon"] };
  cards: Card[];
  tags: string[];
  published_at: string;
};

const SCRIPT_DISPLAY: Package["display"] = {
  title: pt("Roteiro da primeira consulta"),
  summary: pt("Passo a passo para a recepção marcar e preparar a primeira consulta de um paciente novo."),
  category: "service",
  icon: "ListChecks",
};
const scriptCards = (withPreparation: boolean): Card[] => [
  {
    id: "marcar-primeira-consulta",
    title: pt("Marcar a primeira consulta"),
    description: pt("O que confirmar com o paciente antes de reservar o horário."),
    icon: "ListChecks",
    blocks: [
      { heading: pt("Antes de marcar"), body: pt("Confirme o nome completo, o telefone com WhatsApp e se a consulta é particular ou por convênio.") },
      { heading: pt("Na hora de marcar"), body: pt("Ofereça dois horários livres da especialidade e anote a preferência do paciente.") },
      ...(withPreparation
        ? [{ heading: pt("Depois de marcar"), body: pt("Envie o endereço da clínica e o preparo da consulta, se houver.") }]
        : []),
    ],
    action: { label: pt("Abrir a Agenda"), capability: "agenda.open" },
  },
];

const PACKAGES: Package[] = [
  {
    name: "roteiro-primeira-consulta", version: "1.0.0", permissions: ["navigation.agenda"],
    display: SCRIPT_DISPLAY, cards: scriptCards(false), tags: ["recepcao", "agenda"], published_at: "2026-08-12",
  },
  {
    name: "roteiro-primeira-consulta", version: "1.1.0", permissions: ["navigation.agenda"],
    display: SCRIPT_DISPLAY, cards: scriptCards(true), tags: ["recepcao", "agenda"], published_at: "2026-10-02",
  },
  {
    name: "retorno-de-pacientes", version: "1.0.0", permissions: ["navigation.tasks", "navigation.contacts"],
    display: {
      title: pt("Retorno de pacientes"),
      summary: pt("Lembra a equipe de chamar quem precisa voltar: revisão da nutrição, reavaliação da fisioterapia e limpeza odontológica."),
      category: "sales",
      icon: "Lightbulb",
    },
    cards: [
      {
        id: "chamar-para-retorno",
        title: pt("Chamar para o retorno"),
        description: pt("Quem precisa voltar e quando falar com cada um."),
        icon: "Lightbulb",
        blocks: [
          { heading: pt("Nutrição"), body: pt("Revisão do plano alimentar 30 dias depois da primeira consulta.") },
          { heading: pt("Fisioterapia"), body: pt("Reavaliação a cada 10 sessões.") },
          { heading: pt("Odontologia"), body: pt("Limpeza a cada 6 meses.") },
        ],
        action: { label: pt("Abrir Tarefas"), capability: "tasks.open" },
      },
      {
        id: "atualizar-cadastro",
        title: pt("Atualizar o cadastro"),
        description: pt("Confira telefone e convênio antes de chamar."),
        icon: "BookOpen",
        blocks: [{ heading: pt("O que conferir"), body: pt("Telefone com WhatsApp, convênio e a data do último atendimento.") }],
        action: { label: pt("Abrir Contatos"), capability: "contacts.open" },
      },
    ],
    tags: ["retorno", "fidelizacao"],
    published_at: "2026-09-05",
  },
  {
    name: "orientacoes-pos-consulta", version: "1.0.0", permissions: ["navigation.inbox"],
    display: {
      title: pt("Orientações pós-consulta"),
      summary: pt("Textos de apoio para responder dúvidas comuns depois do atendimento, como dieta, exercícios em casa e cuidados após a limpeza."),
      category: "productivity",
      icon: "BookOpen",
    },
    cards: [
      {
        id: "duvidas-depois-da-consulta",
        title: pt("Dúvidas depois da consulta"),
        description: pt("Respostas curtas para as perguntas que mais chegam."),
        icon: "BookOpen",
        blocks: [{ heading: pt("Fisioterapia"), body: pt("Lembre o paciente de repetir os exercícios de casa duas vezes por dia.") }],
        action: { label: pt("Abrir Conversas"), capability: "inbox.open" },
      },
    ],
    tags: ["pos-consulta"],
    published_at: "2026-09-20",
  },
];

function document(p: Package) {
  const manifest = {
    format_version: 1, profile: "declarative", publisher: EDITOR, name: p.name, version: p.version, license: "MIT",
    host_api: HOST_API, permissions: p.permissions, dependencies: [], data: { mode: "none" }, display: p.display,
    configuration: DEFAULT, contributions: { crm_cards: p.cards },
  };
  const text = JSON.stringify(manifest);
  const bytes = Buffer.from(text, "utf8");
  return { manifesto: manifest, texto: text, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
}

function idOf(key: string) {
  const h = createHash("sha256").update(`curso-extensoes:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

type Installation = { id: string; version: string; revision: number; removed_at: string | null };

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  const actor = person.helena;
  const docs = new Map(PACKAGES.map((p) => [`${p.name}@${p.version}`, document(p)]));

  const entries = PACKAGES.map((p) => {
    const d = docs.get(`${p.name}@${p.version}`)!;
    return {
      publisher: EDITOR, name: p.name, version: p.version, license: "MIT", host_api: HOST_API, display: p.display,
      permissions: p.permissions, sha256: d.sha256, byte_length: d.bytes,
      publisher_label: "Guias de Clínica", tags: p.tags, published_at: p.published_at,
    };
  });
  const current = requireValue(await db.from("extension_catalogs").select("id, revision, digest, snapshot").eq("origin", ORIGIN), "catálogo") as Array<{
    id: string; revision: number; digest: string; snapshot: { entries: unknown };
  }>;
  let catalogId = current[0]?.id;
  if (!current[0] || canonical(current[0].snapshot.entries) !== canonical(entries)) {
    const revision = (current[0]?.revision ?? 0) + 1;
    const snapshot = { format_version: 1, origin: ORIGIN, revision: revision, entries: entries };
    const digest = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
    const r = requireValue(await db.rpc("fn_extensions_admit_catalog", {
      p_actor: actor, p_operation: idOf(`admitir:${digest}`), p_snapshot: snapshot, p_digest: digest,
    }), "admitir catálogo") as { catalog_id: string };
    catalogId = r.catalog_id;
  }

  async function readInstallation(name: string): Promise<Installation | null> {
    const rows = requireValue(await db.from("extension_installations").select("id, version, revision, removed_at")
      .eq("catalog_id", catalogId!).eq("publisher", EDITOR).eq("name", name), `instalação ${name}`) as Installation[];
    return rows[0] ?? null;
  }
  async function install(name: string, version: string, inst: Installation | null) {
    const expected = inst?.revision ?? null;
    const op = idOf(`instalar:${name}@${version}:${expected ?? "nenhuma"}`);
    const preparation = requireValue(await db.rpc("fn_extensions_prepare_install", {
      p_actor: actor, p_operation: op, p_catalog: catalogId, p_publisher: EDITOR, p_name: name, p_version: version,
      p_expected_installation_revision: expected,
    }), `preparar ${name}@${version}`) as { status: string };
    if (preparation.status !== "preparing") return;
    const d = docs.get(`${name}@${version}`)!;
    requireValue(await db.rpc("fn_extensions_finish_install", {
      p_actor: actor, p_operation: op, p_manifest: d.manifesto, p_sha256: d.sha256, p_byte_length: d.bytes, p_document: d.texto,
    }), `concluir ${name}@${version}`);
  }
  const TARGETS: Array<[string, string[]]> = [
    ["roteiro-primeira-consulta", ["1.0.0", "1.1.0"]],
    ["retorno-de-pacientes", ["1.0.0"]],
  ];
  const ids: string[] = [];
  for (const [name, versions] of TARGETS) {
    let inst = await readInstallation(name);
    if (!inst) {
      for (const v of versions) {
        await install(name, v, inst);
        inst = await readInstallation(name);
      }
    } else if (inst.removed_at || inst.version !== versions.at(-1)) {
      await install(name, versions.at(-1)!, inst);
      inst = await readInstallation(name);
    }
    if (!inst || inst.version !== versions.at(-1) || inst.removed_at) throw new Error(`instalação ${name} não convergiu`);
    ids.push(inst.id);
  }

  for (const id of ids) {
    const link = requireValue(await db.from("organization_extensions").select("enabled, configuration, revision")
      .eq("organization_id", org).eq("installation_id", id), "vínculo") as Array<{
      enabled: boolean; configuration: Record<string, unknown>; revision: number;
    }>;
    const v = link[0];
    const equal = v && !v.enabled && v.configuration.density === DEFAULT.density
      && v.configuration.show_description === DEFAULT.show_description && !("theme" in v.configuration);
    if (!v || equal) continue;
    requireValue(await db.rpc("fn_extensions_configure", {
      p_actor: actor, p_organization: org, p_installation: id, p_operation: idOf(`configurar:${org}:${id}:${v.revision}`),
      p_expected_revision: v.revision, p_enabled: false, p_configuration: DEFAULT,
    }), "desativar na organização");
  }
}
