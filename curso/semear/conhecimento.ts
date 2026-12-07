import { createHash } from "node:crypto";

import { chunkText, computeContentHash } from "../../lib/ai/rag/chunker";
import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const BUCKET = "ai-policy";
const TEMPLATE = "openai/text-embedding-3-small";
const DAYS = 24 * 60;

const id = (block: string, n: number) => `${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sourceId = (n: number) => id("d1160000", n);
const itemId = (n: number) => id("d1160100", n);
const versionId = (n: number) => id("d1160200", n);
const segmentId = (n: number) => id("d1160300", n);
const PREPARATION_FILE = `${id("d1160400", 1)}.md`;

const CREATED_IN_LESSONS = ["Primeira consulta de nutrição"];

const MISSING_KEY_REASON =
  "Falta uma chave de embedding para indexar. Cadastre uma chave OpenAI ou OpenRouter " +
  "em IA › Credenciais e este material entra sozinho.";
const OPENAI_REFUSAL =
  "Incorrect API key provided: sk-proj-********************************************Xq7w. " +
  "You can find your API key at https://platform.openai.com/account/api-keys.";

type Pair = { q: string; a: string };

const RECEPTION_FAQ: Pair[] = [
  { q: "Qual o horário de funcionamento da clínica?", a: "De segunda a sexta, das 7h às 19h, e aos sábados, das 8h às 12h." },
  { q: "Onde fica a clínica?", a: "Na Rua das Acácias, 120 — 3º andar, Vila Mariana, São Paulo. Há estacionamento conveniado no prédio ao lado." },
  { q: "Vocês atendem por convênio?", a: "Sim, nas consultas médicas: Unimed, Bradesco Saúde e SulAmérica. Fisioterapia, nutrição e pilates são só particulares." },
  { q: "Como faço para remarcar uma consulta?", a: "Avise com pelo menos 24 horas de antecedência, por aqui mesmo no WhatsApp. A remarcação não tem custo." },
  { q: "Quais as formas de pagamento?", a: "Pix, cartão de débito e cartão de crédito em até 3 vezes sem juros." },
];

const PACKAGES: Pair[] = [
  { q: "Quanto custa o pacote de fisioterapia?", a: "O pacote de 10 sessões sai por R$ 1.200, e a sessão avulsa, R$ 140." },
  { q: "As aulas de pilates são em grupo?", a: "Sim, em turmas de até 4 alunos. Também há aula individual, com horário marcado." },
  { q: "Preciso de pedido médico para a fisioterapia?", a: "Não é obrigatório, mas ajuda: traga o pedido e os exames na primeira sessão." },
  { q: "Dá para trocar o horário da aula de pilates?", a: "Sim, avisando com 12 horas de antecedência, dentro do mesmo mês." },
];

const VALUES: Pair[] = [
  { q: "Quanto custa a consulta com a nutricionista?", a: "A primeira consulta custa R$ 250. O retorno, em até 30 dias, custa R$ 150." },
  { q: "Quanto custa a consulta de clínica geral?", a: "R$ 300, com retorno gratuito em até 15 dias." },
  { q: "Vocês dão recibo para reembolso do plano?", a: "Sim. O recibo sai no dia da consulta, com os dados que o plano pede." },
];

const END_OF_YEAR: Pair[] = [
  { q: "A clínica abre entre o Natal e o Ano-Novo?", a: "Em 2025, a clínica fecha de 24/12 a 1º/1 e reabre no dia 2 de janeiro." },
  { q: "Quem atende nos plantões de fim de ano?", a: "Só a recepção, pelo WhatsApp, das 9h às 12h." },
];

const EXAM_PREPARATION = `# Preparo para exames

## Exame de sangue
Jejum de 8 horas. Pode beber água normalmente. Tome os remédios de uso contínuo, a não ser que o médico tenha dito o contrário.

## Ultrassom de abdome
Jejum de 6 horas e bexiga cheia: beba 4 copos de água uma hora antes e não urine até o exame.

## Eletrocardiograma
Não precisa de jejum. Evite passar creme ou óleo no peito no dia do exame.

## No dia do exame
Chegue 15 minutos antes e traga um documento com foto, o pedido médico e a carteirinha do convênio, se tiver.`;

function vector(text: string): string {
  const v: number[] = [];
  let block = createHash("sha256").update(text).digest();
  while (v.length < 1536) {
    for (let i = 0; i + 1 < block.length && v.length < 1536; i += 2) v.push((block.readUInt16BE(i) / 65535) * 2 - 1);
    block = createHash("sha256").update(block).digest();
  }
  const standard = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return `[${v.map((x) => (x / standard).toFixed(6)).join(",")}]`;
}

const translate = (pairs: Pair[]) => pairs.map((p) => ({ q: demo(p.q), a: demo(p.a) }));

export async function clear(c: Context) {
  const { db, org } = c;
  const created = ((await db
    .from("ai_knowledge_sources")
    .select("id, source_metadata")
    .eq("organization_id", org)
    .in("name", CREATED_IN_LESSONS.map(demo))).data ?? []) as Array<{ id: string; source_metadata: { blob_path?: string } | null }>;
  const createdFiles = created.map((f) => f.source_metadata?.blob_path).filter((p): p is string => typeof p === "string");
  if (createdFiles.length) await db.storage.from(BUCKET).remove(createdFiles);
  if (created.length)
    assertNoError(await db.from("ai_knowledge_sources").delete().eq("organization_id", org).in("id", created.map((f) => f.id)), "limpar materiais das lições");
  assertNoError(
    await db.from("ai_knowledge_sources").delete().eq("organization_id", org).in("id", [1, 2, 3, 4, 5].map(sourceId)),
    "limpar materiais",
  );
  await db.storage.from(BUCKET).remove([`${org}/${PREPARATION_FILE}`]);
}

export async function seed(c: Context) {
  const { db, org } = c;
  await clear(c);

  const preparationPath = `${org}/${PREPARATION_FILE}`;
  const preparationText = demo(EXAM_PREPARATION);
  const sending = await db.storage
    .from(BUCKET)
    .upload(preparationPath, Buffer.from(preparationText, "utf8"), { contentType: "text/markdown", upsert: true });
  if (sending.error) throw new Error(`guardar o texto do Preparo para exames: ${sending.error.message}`);

  const reception = translate(RECEPTION_FAQ);
  const packages = translate(PACKAGES);
  const values = translate(VALUES);
  const endOfYear = translate(END_OF_YEAR);

  const faqSegments = (pairs: { q: string; a: string }[]) =>
    pairs.flatMap((p) =>
      chunkText(`Pergunta: ${p.q}\nResposta: ${p.a}`).map((content) => ({ content, metadata: { source_type: "faq", pergunta: p.q } })),
    );
  const preparationSegments = chunkText(preparationText.trim(), { maxChars: 1600, overlapChars: 200 }).map((content) => ({
    content,
    metadata: { source_type: "documento", arquivo: PREPARATION_FILE, extensao: "md" },
  }));

  type Ready = { n: number; trechos: { content: string; metadata: Record<string, unknown> }[]; tipo: string; preparadoHa: number };
  const READY: Ready[] = [
    { n: 1, trechos: faqSegments(reception), tipo: "faq", preparadoHa: 9 * DAYS },
    { n: 2, trechos: preparationSegments, tipo: "documento", preparadoHa: 12 * DAYS },
    { n: 5, trechos: faqSegments(endOfYear), tipo: "faq", preparadoHa: 300 * DAYS },
  ];
  const hashOf = (p: Ready) => computeContentHash(p.trechos.map((t) => t.content).join("\n---\n"));
  const ready = (n: number) => READY.find((p) => p.n === n)!;

  const SOURCES = [
    {
      n: 1, name: demo("Perguntas frequentes da recepção"), source_type: "faq", criadoHa: 9 * DAYS,
      status: "ready", is_active: true, source_metadata: {},
      last_index_status: "success", last_index_error: null, last_indexed_at: timeAgo(9 * DAYS - 1),
      chunks_count: ready(1).trechos.length, content_hash: hashOf(ready(1)),
    },
    {
      n: 2, name: demo("Preparo para exames"), source_type: "documento", criadoHa: 12 * DAYS,
      status: "ready", is_active: true, source_metadata: { blob_path: preparationPath, ext: "md", origem: "texto_colado" },
      last_index_status: "success", last_index_error: null, last_indexed_at: timeAgo(12 * DAYS - 1),
      chunks_count: ready(2).trechos.length, content_hash: hashOf(ready(2)),
    },
    {
      n: 3, name: demo("Pacotes de fisioterapia e pilates"), source_type: "faq", criadoHa: 4 * DAYS,
      status: "ready", is_active: true, source_metadata: {},
      last_index_status: "failed", last_index_error: `embedding falhou no lote 0-3: ${OPENAI_REFUSAL}`, last_indexed_at: null,
      chunks_count: 0, content_hash: null,
    },
    {
      n: 4, name: demo("Valores das consultas particulares"), source_type: "faq", criadoHa: 26 * 60,
      status: "ready", is_active: true, source_metadata: {},
      last_index_status: "sem_credencial", last_index_error: MISSING_KEY_REASON, last_indexed_at: null,
      chunks_count: 0, content_hash: null,
    },
    {
      n: 5, name: demo("Horários de fim de ano 2025"), source_type: "faq", criadoHa: 300 * DAYS,
      status: "archived", is_active: false, source_metadata: {},
      last_index_status: "success", last_index_error: null, last_indexed_at: timeAgo(300 * DAYS - 1),
      chunks_count: ready(5).trechos.length, content_hash: hashOf(ready(5)),
    },
  ];

  assertNoError(
    await db.from("ai_knowledge_sources").insert(
      SOURCES.map(({ n, criadoHa: createdAgo, ...f }) => ({
        ...f,
        id: sourceId(n),
        organization_id: org,
        agent_id: null,
        ingested_at: timeAgo(createdAgo),
        created_at: timeAgo(createdAgo),
        updated_at: n === 5 ? timeAgo(40 * DAYS) : timeAgo(Math.max(createdAgo - 2, 0)),
      })),
    ),
    "materiais",
  );

  let nItem = 0;
  const items = (
    [
      [1, reception, 9 * DAYS],
      [3, packages, 4 * DAYS],
      [4, values, 26 * 60],
      [5, endOfYear, 300 * DAYS],
    ] as const
  ).flatMap(([n, pairs, createdAgo]) =>
    pairs.map((p, position) => ({
      id: itemId(++nItem),
      organization_id: org,
      knowledge_source_id: sourceId(n),
      question: p.q,
      answer: p.a,
      tags: [],
      locale: "pt-BR",
      position,
      created_at: timeAgo(createdAgo),
      updated_at: timeAgo(createdAgo),
    })),
  );
  assertNoError(await db.from("ai_faq_items").insert(items), "perguntas e respostas");

  assertNoError(
    await db.from("ai_knowledge_versions").insert([
      ...READY.map((p) => ({
        id: versionId(p.n),
        organization_id: org,
        agent_id: null,
        knowledge_source_id: sourceId(p.n),
        version_number: 1,
        description: `Indexação de ${p.tipo}`,
        status: "ready",
        is_active: true,
        total_chunks: p.trechos.length,
        embedding_model: TEMPLATE,
        embedding_dims: 1536,
        created_at: timeAgo(p.preparadoHa),
        indexed_at: timeAgo(p.preparadoHa - 1),
        activated_at: timeAgo(p.preparadoHa - 1),
      })),
      {
        id: versionId(3),
        organization_id: org,
        agent_id: null,
        knowledge_source_id: sourceId(3),
        version_number: 1,
        description: "Indexação de faq",
        status: "failed",
        is_active: false,
        total_chunks: 0,
        embedding_model: TEMPLATE,
        embedding_dims: 1536,
        error_message: `embed@lote 0-3: ${OPENAI_REFUSAL}`,
        created_at: timeAgo(4 * DAYS - 1),
      },
    ]),
    "versões de índice",
  );

  let nSegment = 0;
  const segments = READY.flatMap((p) =>
    p.trechos.map((t, position) => ({
      id: segmentId(++nSegment),
      organization_id: org,
      kb_version_id: versionId(p.n),
      knowledge_source_id: sourceId(p.n),
      position,
      content: t.content,
      content_hash: computeContentHash(t.content),
      token_count: Math.ceil(t.content.length / 4),
      embedding: vector(t.content),
      metadata: t.metadata,
      created_at: timeAgo(p.preparadoHa - 1),
    })),
  );
  assertNoError(await db.from("ai_chunks").insert(segments), "trechos");

  for (const p of READY)
    assertNoError(
      await db.from("ai_knowledge_sources").update({ active_kb_version_id: versionId(p.n) }).eq("organization_id", org).eq("id", sourceId(p.n)),
      "versão ativa",
    );
}
