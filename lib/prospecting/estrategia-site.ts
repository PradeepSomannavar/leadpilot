import type { ClasseDeSite, ItemDoRaioX, RaioXDoSite } from "@/lib/prospecting/site-classify";
import {
  citavelNoArgumento,
  descreverProblema,
  problemasMedidos,
  trocarMarcadores,
  type TradutorDeTexto,
} from "@/lib/prospecting/site-classify";
import type { OfertaDaCampanha } from "./schema";
import type { PreviaSalva } from "./previa";
import { sinaisDaEmpresa } from "./sinais-da-empresa";
export type { OfertaDaCampanha } from "./schema";

export interface ObjecaoComResposta {
  objecao: string;
  resposta: string;
}
export interface EstrategiaDoLead {
  cenario: string;
  angulo: string;
  ganchos: string[];
  objecoes: ObjecaoComResposta[];
  proximoPasso: string;
  complementar: string | null;
}

export interface EntradaDaEstrategia {
  classe: ClasseDeSite;
  problemas: string[];
  checklist: RaioXDoSite | null;
  nota: number | null;
  numAvaliacoes: number | null;
  temInstagram: boolean;
  ofertas: OfertaDaCampanha[];
  nicho: string;
  sobrescritaVocabulario?: Record<string, string> | null;
  provisorio: boolean;
  status: string;
  followUpsEnviados: number;
}

const OBJECTIONS_WITHOUT_SITE: ObjecaoComResposta[] = [
  {
    objecao: "I already have Instagram/WhatsApp, I don't need a website",
    resposta:
      "Instagram reaches people who already follow you; the website captures people searching Google who don't know you yet. One complements the other — and the website gives you the professional address that builds trust when closing.",
  },
  {
    objecao: "A website is expensive / not a priority right now",
    resposta:
      "Compare it with ONE customer who searched, didn't find you and closed with the competitor. The website pays for itself with the first customer it brings — and you can start simple.",
  },
  {
    objecao: "I don't have time to look after that",
    resposta:
      "You don't look after anything — texts, photos, publishing and maintenance are on us. Just a short conversation to understand the business.",
  },
];

const OBJECTIONS_SITE_BAD: ObjecaoComResposta[] = [
  {
    objecao: "I already have a website",
    resposta:
      "The point isn't having one, it's the website working in your favor. Today it drives customers away instead of bringing them — and on mobile visitors give up in seconds.",
  },
  {
    objecao: "An acquaintance made it",
    resposta:
      "No disrespect — website technology ages fast, and Google penalizes old foundations. We can keep the content and modernize the foundation.",
  },
  {
    objecao: "I'll check with whoever made the site",
    resposta:
      "Perfect — and if you'd like a no-obligation second opinion, I'll send a free diagnosis of what's wrong so you can compare proposals.",
  },
];

const VOCABULARY_BY_NICHE: Readonly<Record<string, string>> = {
  clinica: "patient scheduling",
  estetica: "patient scheduling",
  restaurante: "reservations and orders",
  imobiliaria: "customer acquisition",
  advocacia: "case acquisition",
  oficina: "service scheduling",
  salao: "appointment booking",
  academia: "enrollments and retention",
};

export function normalizarNicho(niche: string): string {
  return (niche || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

const WITHOUT_TRANSLATION: TradutorDeTexto = (text) => text;

export function vocabularioDoNicho(
  nicheLocal: string,
  override?: Record<string, string> | null,
  t: TradutorDeTexto = WITHOUT_TRANSLATION,
): string {
  const key = normalizarNicho(nicheLocal);
  if (override) {
    for (const [term, vocabulary] of Object.entries(override)) {
      if (key.includes(normalizarNicho(term))) return vocabulary;
    }
  }
  for (const prefix of Object.keys(VOCABULARY_BY_NICHE)) {
    if (key.includes(prefix)) return t(VOCABULARY_BY_NICHE[prefix] as string);
  }
  return key ? trocarMarcadores(t("{nicho} customers"), { nicho: nicheLocal.trim() }) : t("new customers");
}

function hookOfReputation(note: number | null, evaluations: number | null, t: TradutorDeTexto): string {
  const n = note ?? 0;
  const total = evaluations ?? 0;
  if (n >= 4.8 && total >= 50)
    return trocarMarcadores(
      t("Rating {nota} with {total} reviews: plenty of reputation and an established business — results come quickly."),
      { nota: n, total },
    );
  if (n >= 4.5 && total >= 10)
    return trocarMarcadores(
      t("Rating {nota} with {total} reviews: the reputation already exists, it just doesn't work outside Maps."),
      { nota: n, total },
    );
  if (n > 0) return trocarMarcadores(t("Rating {nota} on Google — use it as an opener, never as criticism."), { nota: n });
  return t("No visible reviews — position digital presence as a beginning, not a fix.");
}

function mergeProblems(problems: string[], t: TradutorDeTexto): string | null {
  const textLocal = problems
    .filter((p) => !p.startsWith("falta-"))
    .map((p) => descreverProblema(p, t))
    .slice(0, 3)
    .join("; ");
  return textLocal || null;
}

function phraseOfAutomationSupplement(offers: OfertaDaCampanha[], t: TradutorDeTexto): string | null {
  const crm = offers.includes("automacao_crm");
  const n8n = offers.includes("automacao_n8n");
  if (!offers.includes("site")) {
    if (crm && n8n)
      return t("Automated support answers people who reach out after hours and automations remove repetitive work, without replacing anyone on the team.");
    if (crm)
      return t("Automated support answers people who reach out after hours, without replacing anyone on the team.");
    if (n8n)
      return t("Automations remove repetitive work, without replacing anyone on the team.");
    return null;
  }
  if (crm && n8n)
    return t(
      "Beyond the website, automated support answers people who reach out after hours and automations remove repetitive work, without replacing anyone on the team.",
    );
  if (crm)
    return t(
      "Beyond the website, automated support answers people who reach out after hours, without replacing anyone on the team.",
    );
  if (n8n)
    return t("Beyond the website, automations remove repetitive work, without replacing anyone on the team.");
  return null;
}

export function montarEstrategia(entry: EntradaDaEstrategia, t: TradutorDeTexto = WITHOUT_TRANSLATION): EstrategiaDoLead {
  const objectionsTranslated = (list: ObjecaoComResposta[]): ObjecaoComResposta[] =>
    list.map((o) => ({ objecao: t(o.objecao), resposta: t(o.resposta) }));
  const offersLocal: OfertaDaCampanha[] =
    entry.ofertas.length > 0 ? entry.ofertas : ["site"];
  if (entry.provisorio || entry.classe === "nao-medido") {
    const measured = entry.classe === "nao-medido" && !entry.provisorio;
    return {
      cenario: t(measured ? "Website not measured" : "Verification pending"),
    angulo: t(
        measured
          ? "We couldn't open the site from here (our automated access was blocked or the network is unstable), so there's NO measured fault to mention. Reach out based on what's public and proven — rating, reviews, presence — and don't talk about the site."
          : "The website check was inconclusive (network instability, not a proven fault). No hook until the recheck confirms — reaching out by citing downtime would be lying with data.",
      ),
    ganchos: [],
      objecoes: [],
      proximoPasso: t(
        measured
          ? "Reach out without mentioning the site. To get a diagnosis, run \"Reanalyze website\" from another network or on another day."
          : "Wait for the automatic recheck; if the attempts run out, the verdict stays \"not measured\" and outreach continues without mentioning the site.",
      ),
      complementar: null,
    };
  }
  const vocabularyLocal = vocabularioDoNicho(entry.nicho, entry.sobrescritaVocabulario ?? null, t);
  const hooks: string[] = [hookOfReputation(entry.nota, entry.numAvaliacoes, t)];

  let scenario: string;
  let angle: string;
  let objections: ObjecaoComResposta[] = OBJECTIONS_SITE_BAD;

  const wantsAutomation = offersLocal.includes("automacao_crm") || offersLocal.includes("automacao_n8n");
  const volumeHigh = (entry.numAvaliacoes ?? 0) >= 50;
  let supplement: string | null = wantsAutomation ? phraseOfAutomationSupplement(offersLocal, t) : null;

  if (entry.classe === "site-ok") {
    if (wantsAutomation && volumeHigh) {
      supplement = null;
      scenario = t("Site OK, high demand");
      angle = trocarMarcadores(
        t("Website in good shape and high traffic: the pain isn't the storefront, it's support — unanswered messages and {vocabulario} lost in the volume. The angle is automation (queue, instant reply, automatic follow-up), not the website."),
        { vocabulario: vocabularyLocal },
      );
      objections = [
        {
          objecao: "My support handles it",
          resposta:
            "Great — and it's precisely busy businesses that lose the most in the details: after-hours messages, forgotten follow-ups. Automation doesn't replace anyone, it just makes sure nothing falls through the cracks.",
        },
      ];
      hooks.push(
        t("High volume + site OK: ask how many messages go unanswered per day — the math sells itself."),
      );
    } else {
      return {
        cenario: t("Site OK"),
    angulo: t(
          "No visible technical problem to sell a fix for. If you reach out, the angle shifts to better results (more contacts, better ranking) — otherwise, prioritize the warmer ones.",
        ),
    ganchos: hooks,
        objecoes: [],
        proximoPasso: t(
          "Low priority: it competes with no-website and bad-website leads in the queue. Reach out only if the region or niche is strategic.",
        ),
        complementar: supplement,
      };
    }
  } else if (entry.classe === "agregador" || entry.classe === "sem-site") {
    scenario = t(entry.classe === "agregador" ? "Social media only" : "No website");
    angle =
      trocarMarcadores(
        t("A well-rated business that's invisible to people searching Google outside Maps. Every search with no result is {vocabulario} going to the competitor who shows up."),
        { vocabulario: vocabularyLocal },
      ) +
      " " +
      t(
        entry.temInstagram
          ? "Instagram is active — position the website as the complement that captures searchers, never as a replacement for the social network."
          : "Almost zero digital presence: today only referrals arrive. A website opens the channel for people searching on their own.",
      );
    objections = OBJECTIONS_WITHOUT_SITE;
  } else if (entry.classe === "fora-do-ar") {
    const domainDead = entry.problemas.includes("dns-morto");
    scenario = t("Website down");
    angle = t(
      domainDead
        ? "The website address NO LONGER EXISTS (the domain may have expired) — anyone who clicks the Google link gets nowhere. Open with a courtesy WARNING and offer a new address, fast: the brand loses everyone who searches every day."
        : "The site DOESN'T OPEN — anyone who clicks finds an error. Open with a courtesy WARNING (it creates gratitude, doesn't feel like a sale) and offer to rebuild it fast. Highest urgency, best response.",
    );
    hooks.push(
      t("Say you tried to access it and it's down — you're warning them, not selling. The offer comes after their reaction."),
    );
  } else if (entry.classe === "ssl-invalido" || entry.problemas.includes("sem-https") || entry.problemas.includes("http-sem-redirecionar")) {
    scenario = t("Insecure website");
    angle = t(
      "The browser marks the site as “not secure” — it scares customers away instantly and drops the Google ranking. The reputation they built is being undermined by a red padlock.",
    );
    hooks.push(t("Send a screenshot of the browser warning — it's visual, indisputable, and nobody wants that on their brand."));
  } else if (entry.problemas.includes("nao-mobile")) {
    scenario = t("Site not mobile-friendly");
    angle = trocarMarcadores(
      t("The site breaks on mobile — and almost every local search is on mobile. The site serves well the people who barely exist (desktop) and fails where {vocabulario} actually is."),
      { vocabulario: vocabularyLocal },
    );
    hooks.push(t("Suggest they open their own site on their phone right now — the bad experience sells itself."));
  } else if (entry.problemas.includes("lento")) {
    scenario = t("Slow site");
    angle = t(
      "It works, but takes so long that some visitors give up before seeing anything. It's not about vanity — it's about stopping losing people who already clicked.",
    );
    hooks.push(t("Suggest opening it on 4G without Wi-Fi; with the PageSpeed score in hand, that settles it."));
  } else if (entry.problemas.some((p) => p.startsWith("construtor-"))) {
    scenario = t("Website-builder site");
    angle = t(
      "Ready-made template: it works, but it's the same as thousands of others, without the credibility the reputation deserves. A highly rated business deserves its own website, with its own look.",
    );
    objections = [
      {
        objecao: "The website builder works for me",
        resposta:
          "It works like a makeshift business card: it exists, but doesn't set you apart. Your own website has a professional domain, loads faster and ranks better — a different level of impression.",
      },
      {
        objecao: "I update it myself, it's practical",
        resposta:
          "That stays the same — a simple panel to edit whatever you want. The difference is in the foundation: exclusive design and a structure Google takes seriously.",
      },
    ];
    hooks.push(
      t("Mention that the ready-made template is noticeable — and tie it to the reputation: “a business with this rating deserves a website to match”."),
    );
  } else {
    scenario = t("Website with problems");
    angle = t(
      "The site exists but costs customers. Approach it as a diagnosis: point out the problem in plain language and offer the redesign as a direct solution.",
    );
    const detail = mergeProblems(entry.problemas, t);
    if (detail) hooks.push(trocarMarcadores(t("Problems detected: {detalhe}."), { detalhe: detail }));
  }

  if (entry.temInstagram && entry.classe !== "agregador" && entry.classe !== "sem-site") {
    hooks.push(t("Instagram may be more up to date than the site — use that in favor of the diagnosis."));
  }

  const nextStep =
    entry.followUpsEnviados > 0
      ? trocarMarcadores(
          t("There have already been {n} follow-up(s): generate the next copy with a NEW element (deadline, example, diagnosis) — repeating the argument burns the lead."),
          { n: entry.followUpsEnviados },
        )
      : entry.status === "sent"
        ? t("Lead contacted without reply: light reminder follow-up, with a clear call to action.")
        : ["", "skipped", "failed"].includes(entry.status)
          ? ""
          : t(
              "Generate the outreach preview, review it in your tone and send it over WhatsApp; when they reply, continue with the strategy above. Then mark it as contacted.",
            );

  return { cenario: scenario, angulo: angle, ganchos: hooks, objecoes: objectionsTranslated(objections), proximoPasso: nextStep, complementar: supplement };
}

export function estrategiaDoCandidato(
  data: {
    rating: number | null;
    reviews: number | null;
    socials?: string[] | null;
  },
  site: {
    classe: ClasseDeSite;
    problemas: string[];
    checklist: RaioXDoSite | null;
    provisorio: boolean;
  },
  context: {
    ofertas: OfertaDaCampanha[];
    nicho: string;
    sobrescritaVocabulario?: Record<string, string> | null;
    status: string;
    followUpsEnviados?: number;
  },
): EstrategiaDoLead {
  return montarEstrategia({
    classe: site.classe,
    problemas: site.problemas,
    checklist: site.checklist,
    nota: data.rating,
    numAvaliacoes: data.reviews,
    temInstagram: /instagram/i.test((data.socials ?? []).join(",")),
    ofertas: context.ofertas,
    nicho: context.nicho,
    sobrescritaVocabulario: context.sobrescritaVocabulario ?? null,
    provisorio: site.provisorio,
    status: context.status,
    followUpsEnviados: context.followUpsEnviados ?? 0,
  });
}

const WEIGHTS_OF_SITE: Record<OfertaDaCampanha, Record<string, number>> = {
  site: { "sem-site": 30, agregador: 30, "site-ruim": 22, "fora-do-ar": 25, "ssl-invalido": 25, "site-ok": 10, "nao-medido": 18 },
  automacao_crm: { "sem-site": 20, agregador: 20, "site-ruim": 14, "fora-do-ar": 16, "ssl-invalido": 16, "site-ok": 14, "nao-medido": 18 },
  automacao_n8n: { "sem-site": 20, agregador: 20, "site-ruim": 14, "fora-do-ar": 16, "ssl-invalido": 16, "site-ok": 14, "nao-medido": 18 },
};

const WEIGHT_EVALUATIONS: Record<OfertaDaCampanha, { teto: number; porAvaliacao: number }> = {
  site: { teto: 100, porAvaliacao: 0.3 },
  automacao_crm: { teto: 150, porAvaliacao: 0.4 },
  automacao_n8n: { teto: 150, porAvaliacao: 0.4 },
};

export interface Pontuacao {
  valor: number;
  motivo: string;
}

export function pontuarCandidato(
  noteLocal: number | null,
  countEvaluations: number | null,
  classLocal: ClasseDeSite,
  offerPrimary: OfertaDaCampanha = "site",
  provisional = false,
  t: TradutorDeTexto = WITHOUT_TRANSLATION,
): Pontuacao {
  const pointsNote = Math.max(0, Math.min((noteLocal ?? 0) - 4.0, 1.0)) * 40;
  const banner = WEIGHT_EVALUATIONS[offerPrimary] ?? WEIGHT_EVALUATIONS.site;
  const pointsEvaluations = Math.min(countEvaluations ?? 0, banner.teto) * banner.porAvaliacao;
  const weightsSite = WEIGHTS_OF_SITE[offerPrimary] ?? WEIGHTS_OF_SITE.site;
  const pointsSite = provisional ? 18 : (weightsSite[classLocal] ?? 0);
  const value = Math.round(pointsNote + pointsEvaluations + pointsSite);
  const components: Array<[number, string]> = [
    [pointsNote, t("high rating")],
    [pointsEvaluations, t("review volume")],
    [
      pointsSite,
      t(
        classLocal === "site-ok"
          ? "website in good shape"
          : classLocal === "agregador" || classLocal === "sem-site"
            ? "no website of their own"
            : classLocal === "nao-medido"
              ? "website not measured"
              : "website with problems",
      ),
    ],
  ];
  components.sort((a, b) => b[0] - a[0]);
  const reasonBase =
    components[0]![0] > 0 ? `${components[0]![1]}${components[1]![0] > 0 ? ` + ${components[1]![1]}` : ""}` : t("no positive signals");
  return { valor: value, motivo: provisional ? `${reasonBase} · ${t("verification pending")}` : reasonBase };
}

export const ROTULOS_DA_CLASSE = {
  agregador: "Social media only",
  "sem-site": "No website of their own",
  "site-ok": "Website in good shape",
  "site-ruim": "Website with problems",
  "ssl-invalido": "Insecure website",
  "fora-do-ar": "Website down",
  "nao-medido": "Website not measured",
} as const satisfies Record<ClasseDeSite, string>;

export function rotuloDaClasse(classLocal2: ClasseDeSite, t: (textLocal2: string) => string = (textLocal3) => textLocal3): string {
  return t(ROTULOS_DA_CLASSE[classLocal2]);
}

export const ROTULOS_DO_CHECKLIST = {
  whatsapp: "WhatsApp",
  tel: "Phone",
  mailto: "Email",
  social: "Social media",
  mapa: "Address and map",
  fotos: "Photos",
  titulo: "Title",
  description: "Google description",
  favicon: "Tab icon",
} as const satisfies Record<ItemDoRaioX, string>;

export function rotuloDoItem(item: ItemDoRaioX, t: (textLocal4: string) => string = (textLocal5) => textLocal5): string {
  return t(ROTULOS_DO_CHECKLIST[item]);
}

export interface DadosDeAbordagem {
  dados: Record<string, string>;
}

const MAX_BLOCK_STRATEGY = 900;

export function blocoDeEstrategiaParaAgente(strategy: EstrategiaDoLead): string {
  const parts: string[] = [
    "Outreach strategy defined for this lead (follow the angle):",
    `Scenario: ${strategy.cenario}`,
    `Angle: ${strategy.angulo}`,
  ];
  if (strategy.ganchos.length > 0) {
    parts.push("Hooks:", ...strategy.ganchos.map((g) => `- ${g}`));
  }
  const textLocal6 = parts.join("\n");
  return textLocal6.length > MAX_BLOCK_STRATEGY ? textLocal6.slice(0, MAX_BLOCK_STRATEGY) : textLocal6;
}

export function instrucaoDeAbordagemFria(
  instruction: string,
  qualification: string,
  voice?: string,
  strategyLocal?: EstrategiaDoLead | null,
  onlyGreets = false,
): string {
  const base =
    `${instruction}
Make a short, transparent first approach. The data came from public research, not from a form the person filled in. Don't make up familiarity, results or interest. One question at a time. Criteria to confirm during the conversation: ${qualification}${(onlyGreets
      ? "\nThis first message does NOT present a service, price or proposal: it only greets and confirms it reached the right company."
      : "")}`;
  const withVoice = voice ? `${base}\n${voice}` : base;
  if (!strategyLocal || onlyGreets) return withVoice;
  return `${withVoice}\n${blocoDeEstrategiaParaAgente(strategyLocal)}`;
}

export function montarDadosDeAbordagem(
  data: {
    name: string;
    category: string | null;
    address: string | null;
    website: string | null;
    rating: number | null;
    reviews?: number | null;
    socials: string[];
    phone?: string | null;
    whatsapp?: { existe: boolean; verificado_em: string } | null;
  },
  site: {
    classe: ClasseDeSite;
    problemas: string[];
    conteudo_resumo: string | null;
    provisorio: boolean;
    verificado_em: string;
  } | null,
  preview?: PreviaSalva | null,
): Record<string, string> {
  const dataLocal: Record<string, string> = {
    Company: data.name,
    Industry: data.category ?? "",
    Address: data.address ?? "",
    Website: data.website ?? "",
    ...sinaisDaEmpresa(data),
  };
  if (site && citavelNoArgumento(site)) {
    const problemsLocal = problemasMedidos(site.problemas).map((p) => descreverProblema(p)).filter(Boolean);
    const dataMeasurement = site.verificado_em.slice(0, 10).split("-").reverse().join("/");
    dataLocal["Audit"] =
      `${ROTULOS_DA_CLASSE[site.classe]} (checked on ${dataMeasurement})${(problemsLocal.length > 0 ? ` — ${problemsLocal.slice(0, 3).join("; ")}` : "")}`;
    if (site.conteudo_resumo) dataLocal["Details"] = site.conteudo_resumo;
  }
  if (preview?.texto) dataLocal["Rascunho de abordagem"] = preview.texto;
  return dataLocal;
}
