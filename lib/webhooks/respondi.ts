/**
 * Normalizador específico do Respondi — o form builder por trás da fonte
 * "Respondi — Decola Aí Imobiliário".
 */
import type { MappedLead } from "@/lib/webhooks/inbound";
import { ehChaveDeAnuncio, normalizePhoneBR } from "@/lib/webhooks/inbound";

interface RespondiRawAnswer {
  answer: unknown;
  question: { question_id?: unknown; question_type?: unknown; question_title?: unknown };
}

export interface RespondiPayload {
  form: { form_id?: unknown; form_name?: unknown };
  respondent: {
    date?: unknown;
    score?: unknown;
    status?: unknown;
    answers: Record<string, unknown>;
    raw_answers?: unknown;
    respondent_id?: unknown;
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * True só quando o payload tem a forma exata que o Respondi manda:
 * `form` e `respondent.answers` como objetos.
 */
export function isRespondiPayload(payload: unknown): payload is RespondiPayload {
  if (!isRecord(payload)) return false;
  const { form, respondent } = payload;
  return isRecord(form) && isRecord(respondent) && isRecord(respondent.answers);
}

/**
 * Um campo canônico por chave — cada um com a lista de textos de pergunta
 * conhecidos (mesmo padrão de `DEFAULT_FIELD_MAP` em inbound.ts:
 */
type RespondiField =
  | "name"
  | "phone"
  | "email"
  | "company_name"
  | "instagram_or_site"
  | "city_state"
  | "segment"
  | "role"
  | "monthly_revenue_range"
  | "current_marketing_structure"
  | "current_marketing_investment"
  | "viable_investment_range"
  | "commercial_challenge"
  | "start_timeline"
  | "consent";

const RESPONDI_QUESTION_ALIASES: Record<RespondiField, string[]> = {
  name: ["Qual é o seu nome?", "What's your name?"],
  phone: ["Qual é o melhor WhatsApp para falarmos sobre essa análise?", "What's the best WhatsApp number to talk about this analysis?"],
  email: ["Qual é o seu melhor e-mail?", "What's your best email?"],
  company_name: ["Qual é o nome da sua empresa?", "What's your company's name?"],
  instagram_or_site: ["Qual é o Instagram ou site da empresa?", "What's the company's Instagram or website?"],
  city_state: ["Em qual cidade e estado sua empresa atua?", "In which city and state does your company operate?"],
  segment: ["Qual é o seguimento da sua empresa?", "Qual é o segmento da sua empresa?", "What's your company's industry?"],
  role: ["Qual é a sua função na empresa?", "What's your role in the company?"],
  monthly_revenue_range: ["Qual é o faturamento médio mensal da empresa?", "What's the company's average monthly revenue?"],
  current_marketing_structure: ["Como sua empresa faz marketing e atendimento hoje?", "How does your company handle marketing and customer service today?"],
  current_marketing_investment: ["Quanto sua empresa investe atualmente em marketing por mês?", "How much does your company currently invest in marketing per month?"],
  viable_investment_range: [
    "Considerando estratégia, tecnologia, atendimento e mídia, qual faixa de investimento seria viável para sua empresa crescer?",
    "Considering strategy, technology, customer service and media, what investment range would be viable for your company to grow?",
  ],
  commercial_challenge: ["Hoje, qual é o principal desafio comercial da sua empresa?", "Today, what's your company's main sales challenge?"],
  start_timeline: ["Quando você pretende começar a melhorar essa operação?", "When do you plan to start improving this operation?"],
  consent: ["Autorização de contato", "Contact authorization"],
};

/** Campos que viram custom_fields diretamente (fora nome/telefone/email/consentimento, que têm destino próprio). */
const CUSTOM_FIELD_KEYS: Exclude<RespondiField, "name" | "phone" | "email" | "consent">[] = [
  "company_name",
  "instagram_or_site",
  "city_state",
  "segment",
  "role",
  "monthly_revenue_range",
  "current_marketing_structure",
  "current_marketing_investment",
  "viable_investment_range",
  "commercial_challenge",
  "start_timeline",
];

/**
 * O comentário deste módulo promete que pergunta sem alias é "NUNCA descartada".
 * Um corte cego em 60 caracteres descartava:
 */
function slugifyQuestion(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (base.length <= 60) return base;
  return `${base.slice(0, 60)}_${hashCurto(title)}`;
}

/** FNV-1a de 32 bits, em hex. Distinguir prefixo igual, não resistir a ataque. */
function hashCurto(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export type RespondiConsentSource = "legaltext" | "text_label" | "not_found";

export interface RespondiConsent {
  granted: boolean;
  rawAnswer: string | null;
  detectedVia: RespondiConsentSource;
}

const AFFIRMATIVE = /^(yes|true|sim|aceito|autorizo|concordo)\b/i;

/**
 * Consentimento: prioriza o SINAL ESTRUTURAL do Respondi (`question_type ===
 * "legaltext"` em `raw_answers`, valor booleano-ish "yes"/"no") sobre o texto …
 */
function extractConsent(respondent: RespondiPayload["respondent"]): RespondiConsent {
  const rawAnswers = Array.isArray(respondent.raw_answers) ? respondent.raw_answers : [];
  const legaltext = rawAnswers.find(
    (r): r is RespondiRawAnswer =>
      isRecord(r) && isRecord(r.question) && r.question.question_type === "legaltext",
  );
  if (legaltext) {
    const raw = typeof legaltext.answer === "string" ? legaltext.answer : JSON.stringify(legaltext.answer);
    const granted = typeof legaltext.answer === "string" && AFFIRMATIVE.test(legaltext.answer.trim());
    return { granted, rawAnswer: raw, detectedVia: "legaltext" };
  }
  for (const alias of RESPONDI_QUESTION_ALIASES.consent) {
    const v = respondent.answers[alias];
    if (typeof v === "string" && v.trim()) {
      return { granted: AFFIRMATIVE.test(v.trim()), rawAnswer: v.trim(), detectedVia: "text_label" };
    }
  }
  return { granted: false, rawAnswer: null, detectedVia: "not_found" };
}

export interface RespondiMapped extends MappedLead {
  externalId: string | null;
  consent: RespondiConsent;
  companyName: string | null;
}

export function mapRespondiPayload(payload: RespondiPayload): RespondiMapped {
  const { respondent, form } = payload;
  const answers = respondent.answers;

  const pick = (field: RespondiField): string | null => {
    for (const alias of RESPONDI_QUESTION_ALIASES[field]) {
      const v = answers[alias];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };

  const custom_fields: Record<string, string> = {};
  for (const field of CUSTOM_FIELD_KEYS) {
    const v = pick(field);
    if (v !== null) custom_fields[field] = v;
  }

  // Perguntas do form sem alias conhecido: NUNCA descartadas (diferente do
  // genérico) — entram sob uma chave derivada do próprio texto, pra …
  const matchedTitles = new Set(Object.values(RESPONDI_QUESTION_ALIASES).flat());
  const source_metadata: Record<string, string> = {};
  for (const [title, value] of Object.entries(answers)) {
    if (matchedTitles.has(title)) continue;
    if (typeof value !== "string" || !value.trim()) continue;
    const chave = title.toLowerCase();
    if (chave.startsWith("utm_") || ehChaveDeAnuncio(chave)) {
      source_metadata[chave] = value.trim();
    } else {
      custom_fields[`respondi_q_${slugifyQuestion(title)}`] = value.trim();
    }
  }

  const consent = extractConsent(respondent);
  if (consent.rawAnswer) custom_fields.consent_raw_answer = consent.rawAnswer;
  custom_fields.consent_marketing_status = consent.granted ? "granted" : "declined";

  if (typeof respondent.score === "number") custom_fields.respondi_score = String(respondent.score);
  if (typeof respondent.status === "string") custom_fields.respondi_status = respondent.status;
  if (typeof form.form_id === "string") custom_fields.respondi_form_id = form.form_id;
  if (typeof form.form_name === "string") custom_fields.respondi_form_name = form.form_name;
  if (typeof respondent.respondent_id === "string") {
    custom_fields.respondi_respondent_id = respondent.respondent_id;
  }

  const externalId =
    typeof respondent.respondent_id === "string" && respondent.respondent_id.trim()
      ? `respondi:${respondent.respondent_id.trim()}`
      : null;

  return {
    name: pick("name"),
    phone: normalizePhoneBR(pick("phone")),
    email: pick("email"),
    custom_fields,
    source_metadata,
    externalId,
    consent,
    companyName: pick("company_name"),
  };
}

/** Título do card: empresa + contato — nunca um rótulo genérico fixo. */
export function respondiLeadTitle(mapped: RespondiMapped): string {
  if (mapped.companyName && mapped.name) return `${mapped.companyName} — ${mapped.name}`;
  return mapped.companyName ?? mapped.name ?? mapped.phone ?? mapped.email ?? "Unnamed lead";
}

/**
 * A forma completa que `contacts.consent` exige quando eu decido gravar
 * concessão — a coluna tem DEFAULT com as 3 chaves (marketing/transactional/ …
 */
export function buildContactConsentGrant(formId: string | null): {
  marketing: { granted_at: string; source: string; version: string | null };
  transactional: { granted_at: null; source: null; version: null };
  profiling: { granted_at: null; source: null; version: null };
} {
  return {
    marketing: { granted_at: new Date().toISOString(), source: "webhook:respondi", version: formId },
    transactional: { granted_at: null, source: null, version: null },
    profiling: { granted_at: null, source: null, version: null },
  };
}

/** A RECUSA, gravada como fato positivo — e este é o ponto inteiro. */
export function buildContactConsentDenial(formId: string | null): {
  marketing: { granted_at: null; declined_at: string; source: string; version: string | null };
  transactional: { granted_at: null; source: null; version: null };
  profiling: { granted_at: null; source: null; version: null };
} {
  return {
    marketing: {
      granted_at: null,
      declined_at: new Date().toISOString(),
      source: "webhook:respondi",
      version: formId,
    },
    transactional: { granted_at: null, source: null, version: null },
    profiling: { granted_at: null, source: null, version: null },
  };
}
