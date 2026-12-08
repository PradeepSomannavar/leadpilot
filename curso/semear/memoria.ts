import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const DAYS = 24 * 60;
const id = (block: string, n: number) => `${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const versionId = (n: number) => id("d1170000", n);
const learningId = (n: number) => id("d1170100", n);

const DOCUMENT_V1 = [
  "Você atende pela Clínica Bem Viver, na Rua das Acácias, 120 — 3º andar, Vila Mariana, São Paulo.",
  "Horário de atendimento: segunda a sexta, das 7h às 19h, e sábado, das 8h às 12h.",
  "Chame o paciente pelo primeiro nome e escreva frases curtas.",
].join("\n");

const DOCUMENT_V2 = [
  DOCUMENT_V1,
  "Nunca dê diagnóstico nem indique remédio. Se o paciente contar uma dor forte ou um sintoma grave, oriente procurar um pronto-socorro.",
  "Não prometa desconto. Valores e convênios, confirme com a recepção antes de responder.",
].join("\n");

const DOCUMENT_OF_LESSON = [
  DOCUMENT_V2,
  "Para remarcar uma consulta, peça aviso de pelo menos 24 horas. A remarcação não tem custo.",
].join("\n");

const CREATED_IN_LESSONS = ["Retorno em até 30 dias não é cobrado"];

const proposalTitle = (text: string) => (text.length > 80 ? `${text.slice(0, 77)}...` : text);

const inTwoLanguages = (texts: string[]) => [...new Set([...texts, ...texts.map((t) => demo(t))])];

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;

  assertNoError(await db.from("org_memory_pointers").delete().eq("organization_id", org), "limpar ponteiro da memória");
  const VERSIONS = [
    { n: 1, version_number: 1, content: DOCUMENT_V1, criadaHa: 34 * DAYS + 185 },
    { n: 2, version_number: 2, content: DOCUMENT_V2, criadaHa: 6 * DAYS + 70 },
  ];
  assertNoError(
    await db.from("org_memory_versions").delete().eq("organization_id", org).in("id", VERSIONS.map((v) => versionId(v.n))),
    "limpar versões da memória",
  );
  assertNoError(
    await db.from("org_memory_versions").delete().eq("organization_id", org).in("content", inTwoLanguages([DOCUMENT_OF_LESSON])),
    "limpar versão publicada na lição",
  );
  assertNoError(
    await db.from("org_memory_versions").insert(
      VERSIONS.map((v) => ({
        id: versionId(v.n),
        organization_id: org,
        version_number: v.version_number,
        content: demo(v.content),
        created_by: person.helena,
        created_at: timeAgo(v.criadaHa),
      })),
    ),
    "versões da memória",
  );
  assertNoError(
    await db
      .from("org_memory_pointers")
      .insert({ organization_id: org, version_id: versionId(2), updated_at: timeAgo(6 * DAYS + 70) }),
    "ponteiro da memória",
  );

  const automaticText = demo(
    "Quando o paciente perguntar se o exame de sangue precisa de jejum, responda: jejum de 8 horas, e pode beber água.",
  );
  const LEARNINGS = [
    {
      n: 1,
      title: demo("Pacientes do pilates preferem o fim da tarde"),
      body: demo(
        "Nas últimas conversas, quase todos os pedidos de aula experimental de pilates foram para depois das 17h. Ofereça primeiro os horários do fim da tarde.",
      ),
      source: "agent",
      status: "active",
      created_by: null,
      criadoHa: 1 * DAYS + 140,
    },
    {
      n: 2,
      title: proposalTitle(automaticText),
      body: automaticText,
      source: "flywheel",
      status: "active",
      created_by: person.helena,
      criadoHa: 3 * DAYS + 300,
    },
    {
      n: 3,
      title: demo("Estacionamento conveniado"),
      body: demo(
        "O estacionamento conveniado fica no prédio ao lado. Com o carimbo da recepção, a primeira hora é grátis.",
      ),
      source: "manual",
      status: "active",
      created_by: person.helena,
      criadoHa: 10 * DAYS + 45,
    },
    {
      n: 4,
      title: demo("Primeira aula de pilates grátis"),
      body: demo("Durante a promoção de inverno, a primeira aula experimental de pilates não é cobrada."),
      source: "manual",
      status: "archived",
      created_by: person.helena,
      criadoHa: 40 * DAYS + 200,
    },
  ];
  assertNoError(
    await db.from("org_memory_entries").delete().eq("organization_id", org).in("id", LEARNINGS.map((a) => learningId(a.n))),
    "limpar aprendizados",
  );
  assertNoError(
    await db.from("org_memory_entries").delete().eq("organization_id", org).in("title", inTwoLanguages(CREATED_IN_LESSONS)),
    "limpar aprendizados das lições",
  );
  assertNoError(
    await db.from("org_memory_entries").insert(
      LEARNINGS.map(({ n, criadoHa: createdAgo, ...a }) => ({
        ...a,
        id: learningId(n),
        organization_id: org,
        created_at: timeAgo(createdAgo),
        updated_at: a.status === "archived" ? timeAgo(12 * DAYS) : timeAgo(createdAgo),
      })),
    ),
    "aprendizados",
  );
}
