import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const versionId = (n: number) => `d1180000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 24 * 60;

const APPOINTMENT = "agendamento";
const OBJECTION = "objecao-preco";
const PREPARATION_PT = "preparo-primeira-consulta";

const BASE_TAG = "primeira-consulta";

const PREPARATION_BODY = [
  "# Preparo para a primeira consulta",
  "",
  "## Quando usar",
  "O paciente vai à Clínica Bem Viver pela primeira vez e pergunta o que levar ou como se preparar.",
  "",
  "## O que fazer",
  "1. Pergunte se a consulta é de nutrição ou de fisioterapia.",
  "2. Peça para chegar 15 minutos antes, para o cadastro na recepção.",
  "3. Lembre o paciente de trazer documento com foto e, se for pelo convênio, a carteirinha.",
  "4. Fisioterapia: peça para vir com roupa confortável.",
  "5. Nutrição: peça os exames de sangue dos últimos 6 meses, se o paciente tiver.",
  "6. Jejum: explique que não é preciso jejum para a primeira consulta.",
  "",
  "## O que não fazer",
  "- Não confirme a cobertura do convênio: diga que a recepção confere na chegada.",
  "- Não dê orientação de saúde: isso é com o profissional, na consulta.",
];

const PREPARATION_WORDS = [
  "primeira consulta",
  "primeira vez",
  "o que levar",
  "o que preciso levar",
  "carteirinha",
  "convênio",
];

const CLINIC_WORDS = ["avaliação", "encaixe"];

type Matcher = { any_keywords: string[]; probe_keywords?: string[]; any_tags?: string[] };
type PlatformVersion = { id: string; description: string; body: string; matcher: Matcher; created_at: string };

export async function seed(c: Context) {
  const { db, org } = c;
  const preparation = demo(PREPARATION_PT);

  const NAMES = [...new Set([APPOINTMENT, OBJECTION, PREPARATION_PT, preparation])];
  assertNoError(
    await db.from("skill_pointers").delete().eq("organization_id", org).in("name", NAMES),
    "apagar ponteiros de skill da organização",
  );
  assertNoError(
    await db.from("skill_versions").delete().eq("organization_id", org).in("name", NAMES),
    "apagar versões de skill da organização",
  );

  const pointer = requireValue(
    await db.from("skill_pointers").select("version_id").is("organization_id", null).eq("name", APPOINTMENT).maybeSingle(),
    "ponteiro de plataforma de agendamento",
  ) as { version_id: string };
  const versions = requireValue(
    await db
      .from("skill_versions")
      .select("id, description, body, matcher, created_at")
      .is("organization_id", null)
      .eq("name", APPOINTMENT)
      .order("created_at", { ascending: true }),
    "versões de plataforma de agendamento",
  ) as PlatformVersion[];
  const old = versions.find((v) => v.id !== pointer.version_id);
  if (!old) {
    throw new Error(
      "o catálogo não tem versão anterior de 'agendamento' — o aviso de versão nova não tem como aparecer nesta instalação",
    );
  }
  requireValue(
    await db.from("skill_pointers").select("name").is("organization_id", null).eq("name", OBJECTION).maybeSingle(),
    "ponteiro de plataforma de objecao-preco",
  );

  const wordsOfClinic = CLINIC_WORDS.map((p) => demo(p));
  const installed = timeAgo(60 * DAY);
  const edited = timeAgo(15 * DAY);
  assertNoError(
    await db.from("skill_versions").insert([
      {
        id: versionId(1),
        organization_id: org,
        name: APPOINTMENT,
        description: old.description,
        body: old.body,
        matcher: old.matcher,
        manifest: [],
        forked_from_version_id: old.id,
        created_at: installed,
      },
      {
        id: versionId(2),
        organization_id: org,
        name: APPOINTMENT,
        description: old.description,
        body: old.body,
        matcher: { ...old.matcher, any_keywords: [...old.matcher.any_keywords, ...wordsOfClinic] },
        manifest: [],
        forked_from_version_id: old.id,
        created_at: edited,
      },
      {
        id: versionId(3),
        organization_id: org,
        name: preparation,
        description: demo(
          "Orienta o paciente sobre como se preparar para a primeira consulta: o que levar, a que horas chegar e o que não precisa fazer.",
        ),
        body: PREPARATION_BODY.map((row) => (row === "" ? "" : demo(row))).join("\n") + "\n",
        matcher: { any_keywords: PREPARATION_WORDS.map((p) => demo(p)), any_tags: [BASE_TAG] },
        manifest: [],
        forked_from_version_id: null,
        created_at: timeAgo(25 * DAY),
      },
    ]),
    "versões de skill da clínica",
  );
  assertNoError(
    await db.from("skill_pointers").insert([
      { organization_id: org, name: APPOINTMENT, version_id: versionId(2), updated_at: edited },
      { organization_id: org, name: preparation, version_id: versionId(3), updated_at: timeAgo(25 * DAY) },
    ]),
    "ponteiros de skill da clínica",
  );
}
