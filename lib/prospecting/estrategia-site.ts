/**
 * Estratégia de abordagem por lead: auditoria × ofertas × nicho.
 *
 * A auditoria (`ClasseDeSite` + problemas + checklist de `site-classify.ts`) é
 * fato e não muda; esta função é a LEITURA — qual ângulo vende para este lead,
 * nesta campanha, neste nicho. Função pura: mesma entrada, mesma estratégia,
 * sem rede e sem modelo. O que a IA escreve depois (a copy) cita a estratégia;
 * o que o humano lê antes (objeções) fica na tela, nunca no prompt.
 */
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
  /** Frase da oferta de automação, ao lado do ângulo de site. `null` sem automação na campanha. */
  complementar: string | null;
}

export interface EntradaDaEstrategia {
  classe: ClasseDeSite;
  /** Códigos do vocabulário fechado (ex: "nao-mobile", "construtor-Wix", "falta-whatsapp"). */
  problemas: string[];
  checklist: RaioXDoSite | null;
  nota: number | null;
  numAvaliacoes: number | null;
  temInstagram: boolean;
  ofertas: OfertaDaCampanha[];
  nicho: string;
  /** Sobrescrita de vocabulário da org (`settings.prospeccao.vocabulario`). */
  sobrescritaVocabulario?: Record<string, string> | null;
  /** Provisório = verificação inconclusiva: sem ângulo de conserto. */
  provisorio: boolean;
  status: string;
  followUpsEnviados: number;
}

const OBJETOES_SEM_SITE: ObjecaoComResposta[] = [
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

const OBJETOES_SITE_RUIM: ObjecaoComResposta[] = [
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

/** Vocabulário por nicho (base em código; override por org em settings). Nicho novo = linha nova. */
const VOCABULARIO_POR_NICHO: Readonly<Record<string, string>> = {
  clinica: "patient scheduling",
  estetica: "patient scheduling",
  restaurante: "reservations and orders",
  imobiliaria: "customer acquisition",
  advocacia: "case acquisition",
  oficina: "service scheduling",
  salao: "appointment booking",
  academia: "enrollments and retention",
};

export function normalizarNicho(nicho: string): string {
  return (nicho || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

/** Sem tradutor = português: é o que o agente recebe. A tela passa o `t()` do idioma. */
const SEM_TRADUCAO: TradutorDeTexto = (texto) => texto;

/** A sobrescrita é texto da organização e não passa pelo `t`; o mapa base passa. */
export function vocabularioDoNicho(
  nicho: string,
  sobrescrita?: Record<string, string> | null,
  t: TradutorDeTexto = SEM_TRADUCAO,
): string {
  const chave = normalizarNicho(nicho);
  if (sobrescrita) {
    for (const [termo, vocabulario] of Object.entries(sobrescrita)) {
      if (chave.includes(normalizarNicho(termo))) return vocabulario;
    }
  }
  for (const prefixo of Object.keys(VOCABULARIO_POR_NICHO)) {
    if (chave.includes(prefixo)) return t(VOCABULARIO_POR_NICHO[prefixo] as string);
  }
  return chave ? trocarMarcadores(t("{nicho} customers"), { nicho: nicho.trim() }) : t("new customers");
}

function ganchoDeReputacao(nota: number | null, avaliacoes: number | null, t: TradutorDeTexto): string {
  const n = nota ?? 0;
  const total = avaliacoes ?? 0;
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

function juntarProblemas(problemas: string[], t: TradutorDeTexto): string | null {
  const texto = problemas
    .filter((p) => !p.startsWith("falta-"))
    .map((p) => descreverProblema(p, t))
    .slice(0, 3)
    .join("; ");
  return texto || null;
}

/**
 * A frase da oferta de automação que vai ao lado do ângulo de site. Sem automação
 * marcada na campanha, `null`. Com as duas, uma frase só com as duas.
 */
function fraseDeAutomacaoComplementar(ofertas: OfertaDaCampanha[], t: TradutorDeTexto): string | null {
  const crm = ofertas.includes("automacao_crm");
  const n8n = ofertas.includes("automacao_n8n");
  if (!ofertas.includes("site")) {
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

/**
 * Melhor ângulo = auditoria × primeira oferta aplicável ao caso.
 * `ofertas[0]` (primária) decide empates; default `["site"]` = comportamento atual.
 */
export function montarEstrategia(entrada: EntradaDaEstrategia, t: TradutorDeTexto = SEM_TRADUCAO): EstrategiaDoLead {
  const objecoesTraduzidas = (lista: ObjecaoComResposta[]): ObjecaoComResposta[] =>
    lista.map((o) => ({ objecao: t(o.objecao), resposta: t(o.resposta) }));
  const ofertas: OfertaDaCampanha[] =
    entrada.ofertas.length > 0 ? entrada.ofertas : ["site"];
  // Provisório primeiro: verificação inconclusiva não gera ângulo de conserto
  // (vender em cima de timeout seria queimar o lead com gancho falso).
  // `nao-medido` é o mesmo caso, já congelado: não olhamos o site (bloqueio
  // anti-robô, rede), então não há o que citar. Antes o timeout congelava
  // "fora do ar" e a primeira mensagem dizia que o site não abre (#3723).
  if (entrada.provisorio || entrada.classe === "nao-medido") {
    const medido = entrada.classe === "nao-medido" && !entrada.provisorio;
    return {
      cenario: t(medido ? "Website not measured" : "Verification pending"),
      angulo: t(
        medido
          ? "We couldn't open the site from here (our automated access was blocked or the network is unstable), so there's NO measured fault to mention. Reach out based on what's public and proven — rating, reviews, presence — and don't talk about the site."
          : "The website check was inconclusive (network instability, not a proven fault). No hook until the recheck confirms — reaching out by citing downtime would be lying with data.",
      ),
      ganchos: [],
      objecoes: [],
      proximoPasso: t(
        medido
          ? "Reach out without mentioning the site. To get a diagnosis, run \"Reanalyze website\" from another network or on another day."
          : "Wait for the automatic recheck; if the attempts run out, the verdict stays \"not measured\" and outreach continues without mentioning the site.",
      ),
      complementar: null,
    };
  }
  const vocabulario = vocabularioDoNicho(entrada.nicho, entrada.sobrescritaVocabulario ?? null, t);
  const ganchos: string[] = [ganchoDeReputacao(entrada.nota, entrada.numAvaliacoes, t)];

  let cenario: string;
  let angulo: string;
  let objecoes: ObjecaoComResposta[] = OBJETOES_SITE_RUIM;

  const querAutomacao = ofertas.includes("automacao_crm") || ofertas.includes("automacao_n8n");
  const volumeAlto = (entrada.numAvaliacoes ?? 0) >= 50;
  // Fora do ramo "Site ok, demanda alta" (ali a automação já é o ângulo), a oferta
  // de automação vira frase ao lado do ângulo de site, em qualquer classe.
  let complementar: string | null = querAutomacao ? fraseDeAutomacaoComplementar(ofertas, t) : null;

  if (entrada.classe === "site-ok") {
    if (querAutomacao && volumeAlto) {
      complementar = null;
      cenario = t("Site OK, high demand");
      angulo = trocarMarcadores(
        t("Website in good shape and high traffic: the pain isn't the storefront, it's support — unanswered messages and {vocabulario} lost in the volume. The angle is automation (queue, instant reply, automatic follow-up), not the website."),
        { vocabulario },
      );
      objecoes = [
        {
          objecao: "My support handles it",
          resposta:
            "Great — and it's precisely busy businesses that lose the most in the details: after-hours messages, forgotten follow-ups. Automation doesn't replace anyone, it just makes sure nothing falls through the cracks.",
        },
      ];
      ganchos.push(
        t("High volume + site OK: ask how many messages go unanswered per day — the math sells itself."),
      );
    } else {
      return {
        cenario: t("Site OK"),
        angulo: t(
          "No visible technical problem to sell a fix for. If you reach out, the angle shifts to better results (more contacts, better ranking) — otherwise, prioritize the warmer ones.",
        ),
        ganchos,
        objecoes: [],
        proximoPasso: t(
          "Low priority: it competes with no-website and bad-website leads in the queue. Reach out only if the region or niche is strategic.",
        ),
        complementar,
      };
    }
  } else if (entrada.classe === "agregador" || entrada.classe === "sem-site") {
    cenario = t(entrada.classe === "agregador" ? "Social media only" : "No website");
    angulo =
      trocarMarcadores(
        t("A well-rated business that's invisible to people searching Google outside Maps. Every search with no result is {vocabulario} going to the competitor who shows up."),
        { vocabulario },
      ) +
      " " +
      t(
        entrada.temInstagram
          ? "Instagram is active — position the website as the complement that captures searchers, never as a replacement for the social network."
          : "Almost zero digital presence: today only referrals arrive. A website opens the channel for people searching on their own.",
      );
    objecoes = OBJETOES_SEM_SITE;
  } else if (entrada.classe === "fora-do-ar") {
    const dominioMorto = entrada.problemas.includes("dns-morto");
    cenario = t("Website down");
    angulo = t(
      dominioMorto
        ? "The website address NO LONGER EXISTS (the domain may have expired) — anyone who clicks the Google link gets nowhere. Open with a courtesy WARNING and offer a new address, fast: the brand loses everyone who searches every day."
        : "The site DOESN'T OPEN — anyone who clicks finds an error. Open with a courtesy WARNING (it creates gratitude, doesn't feel like a sale) and offer to rebuild it fast. Highest urgency, best response.",
    );
    ganchos.push(
      t("Say you tried to access it and it's down — you're warning them, not selling. The offer comes after their reaction."),
    );
  } else if (entrada.classe === "ssl-invalido" || entrada.problemas.includes("sem-https") || entrada.problemas.includes("http-sem-redirecionar")) {
    cenario = t("Insecure website");
    angulo = t(
      "The browser marks the site as “not secure” — it scares customers away instantly and drops the Google ranking. The reputation they built is being undermined by a red padlock.",
    );
    ganchos.push(t("Send a screenshot of the browser warning — it's visual, indisputable, and nobody wants that on their brand."));
  } else if (entrada.problemas.includes("nao-mobile")) {
    cenario = t("Site not mobile-friendly");
    angulo = trocarMarcadores(
      t("The site breaks on mobile — and almost every local search is on mobile. The site serves well the people who barely exist (desktop) and fails where {vocabulario} actually is."),
      { vocabulario },
    );
    ganchos.push(t("Suggest they open their own site on their phone right now — the bad experience sells itself."));
  } else if (entrada.problemas.includes("lento")) {
    cenario = t("Slow site");
    angulo = t(
      "It works, but takes so long that some visitors give up before seeing anything. It's not about vanity — it's about stopping losing people who already clicked.",
    );
    ganchos.push(t("Suggest opening it on 4G without Wi-Fi; with the PageSpeed score in hand, that settles it."));
  } else if (entrada.problemas.some((p) => p.startsWith("construtor-"))) {
    cenario = t("Website-builder site");
    angulo = t(
      "Ready-made template: it works, but it's the same as thousands of others, without the credibility the reputation deserves. A highly rated business deserves its own website, with its own look.",
    );
    objecoes = [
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
    ganchos.push(
      t("Mention that the ready-made template is noticeable — and tie it to the reputation: “a business with this rating deserves a website to match”."),
    );
  } else {
    cenario = t("Website with problems");
    angulo = t(
      "The site exists but costs customers. Approach it as a diagnosis: point out the problem in plain language and offer the redesign as a direct solution.",
    );
    const detalhe = juntarProblemas(entrada.problemas, t);
    if (detalhe) ganchos.push(trocarMarcadores(t("Problems detected: {detalhe}."), { detalhe }));
  }

  // O checklist NÃO entra em gancho (#3723). `falta-tel`, `falta-fotos`,
  // `falta-titulo` são melhoria — e três delas eram mentira (site com `wa.me`,
  // título curto, página montada por JavaScript). Gancho é só o que a medição
  // provou e qualquer pessoa confirma abrindo o site, e disso já cuidam os
  // ramos acima: não abre, domínio morto, "não seguro", quebrado no celular.
  if (entrada.temInstagram && entrada.classe !== "agregador" && entrada.classe !== "sem-site") {
    ganchos.push(t("Instagram may be more up to date than the site — use that in favor of the diagnosis."));
  }

  // `status` é o de `prospecting_candidates` ('new','queued','sending','sent',
  // 'skipped','failed'): só 'sent' foi abordado. Vazio = quem chama não sabe (o
  // Inbox): sem passo, em vez de afirmar um contato que talvez não houve.
  // 'skipped' (a triagem descartou) e 'failed' também ficam sem passo: sugerir
  // envio convidaria a abordar quem foi barrado.
  const proximoPasso =
    entrada.followUpsEnviados > 0
      ? trocarMarcadores(
          t("There have already been {n} follow-up(s): generate the next copy with a NEW element (deadline, example, diagnosis) — repeating the argument burns the lead."),
          { n: entrada.followUpsEnviados },
        )
      : entrada.status === "sent"
        ? t("Lead contacted without reply: light reminder follow-up, with a clear call to action.")
        : ["", "skipped", "failed"].includes(entrada.status)
          ? ""
          : t(
              "Generate the outreach preview, review it in your tone and send it over WhatsApp; when they reply, continue with the strategy above. Then mark it as contacted.",
            );

  return { cenario, angulo, ganchos, objecoes: objecoesTraduzidas(objecoes), proximoPasso, complementar };
}

/**
 * A estratégia do candidato a partir do veredito EFETIVO (`siteEfetivo`) e do
 * contexto da campanha. Fonte única: a TELA (prévia) e o ENVIO (worker) chamam
 * esta função — sem isso o ângulo que a pessoa revisa na prévia e o que o agente
 * recebe no envio divergem, e o par tela×envio se rompe em silêncio.
 */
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
  contexto: {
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
    ofertas: contexto.ofertas,
    nicho: contexto.nicho,
    sobrescritaVocabulario: contexto.sobrescritaVocabulario ?? null,
    provisorio: site.provisorio,
    status: contexto.status,
    followUpsEnviados: contexto.followUpsEnviados ?? 0,
  });
}

/** Pesos do site por oferta primária. v1 travada por teste; retuning exige medição. */
const PESOS_DO_SITE: Record<OfertaDaCampanha, Record<string, number>> = {
  site: { "sem-site": 30, agregador: 30, "site-ruim": 22, "fora-do-ar": 25, "ssl-invalido": 25, "site-ok": 10, "nao-medido": 18 },
  automacao_crm: { "sem-site": 20, agregador: 20, "site-ruim": 14, "fora-do-ar": 16, "ssl-invalido": 16, "site-ok": 14, "nao-medido": 18 },
  automacao_n8n: { "sem-site": 20, agregador: 20, "site-ruim": 14, "fora-do-ar": 16, "ssl-invalido": 16, "site-ok": 14, "nao-medido": 18 },
};

const PESO_AVALIACOES: Record<OfertaDaCampanha, { teto: number; porAvaliacao: number }> = {
  site: { teto: 100, porAvaliacao: 0.3 },
  automacao_crm: { teto: 150, porAvaliacao: 0.4 },
  automacao_n8n: { teto: 150, porAvaliacao: 0.4 },
};

export interface Pontuacao {
  valor: number;
  /** Qual parcela dominou — score sem motivo não é exibido. */
  motivo: string;
}

/**
 * Score 0–100: nota (0–40) + volume de avaliações + situação do site.
 * Espelhado em SQL na query da fila (ordenação com paginação).
 */
export function pontuarCandidato(
  nota: number | null,
  numAvaliacoes: number | null,
  classe: ClasseDeSite,
  ofertaPrimaria: OfertaDaCampanha = "site",
  provisorio = false,
  t: TradutorDeTexto = SEM_TRADUCAO,
): Pontuacao {
  const pontosNota = Math.max(0, Math.min((nota ?? 0) - 4.0, 1.0)) * 40;
  const faixa = PESO_AVALIACOES[ofertaPrimaria] ?? PESO_AVALIACOES.site;
  const pontosAvaliacoes = Math.min(numAvaliacoes ?? 0, faixa.teto) * faixa.porAvaliacao;
  const pesosSite = PESOS_DO_SITE[ofertaPrimaria] ?? PESOS_DO_SITE.site;
  // Provisório e `nao-medido` não são classe de mérito: peso neutro. Sem isso o
  // não-verificado herdaria o peso do "fora do ar" e furaria a fila.
  const pontosSite = provisorio ? 18 : (pesosSite[classe] ?? 0);
  const valor = Math.round(pontosNota + pontosAvaliacoes + pontosSite);
  const parcelas: Array<[number, string]> = [
    [pontosNota, t("high rating")],
    [pontosAvaliacoes, t("review volume")],
    [
      pontosSite,
      t(
        classe === "site-ok"
          ? "website in good shape"
          : classe === "agregador" || classe === "sem-site"
            ? "no website of their own"
            : classe === "nao-medido"
              ? "website not measured"
              : "website with problems",
      ),
    ],
  ];
  parcelas.sort((a, b) => b[0] - a[0]);
  const motivoBase =
    parcelas[0]![0] > 0 ? `${parcelas[0]![1]}${parcelas[1]![0] > 0 ? ` + ${parcelas[1]![1]}` : ""}` : t("no positive signals");
  return { valor, motivo: provisorio ? `${motivoBase} · ${t("verification pending")}` : motivoBase };
}

/**
 * Rótulos PT-BR por classe — `Record` fechado (padrão `SCORE_BAND_LABELS`):
 * classe nova sem rótulo não compila. A tela aplica `t()` em cima.
 */
export const ROTULOS_DA_CLASSE = {
  agregador: "Social media only",
  "sem-site": "No website of their own",
  "site-ok": "Website in good shape",
  "site-ruim": "Website with problems",
  "ssl-invalido": "Insecure website",
  "fora-do-ar": "Website down",
  "nao-medido": "Website not measured",
} as const satisfies Record<ClasseDeSite, string>;

export function rotuloDaClasse(classe: ClasseDeSite, t: (texto: string) => string = (texto) => texto): string {
  return t(ROTULOS_DA_CLASSE[classe]);
}

/** Rótulos PT-BR dos itens do raio-X para a tela (a UI aplica `t()`). */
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

export function rotuloDoItem(item: ItemDoRaioX, t: (texto: string) => string = (texto) => texto): string {
  return t(ROTULOS_DO_CHECKLIST[item]);
}

export interface DadosDeAbordagem {
  dados: Record<string, string>;
}

const MAX_BLOCO_ESTRATEGIA = 900;

/**
 * O bloco de ESTRATÉGIA para a instrução do agente (lado `system`).
 *
 * Só texto fixo e números que o PRÓPRIO sistema produziu — cenário, ângulo,
 * ganchos (as objeções ficam na tela). NUNCA conteúdo publicado por terceiros (nome do negócio,
 * endereço, resumo do HTML): a instrução sobe para o `system`, longe da cerca
 * de nonce, e o texto do site de outra pessoa virando instrução de sistema é a
 * porta de injeção pela lateral. O que é de terceiro fica nos DADOS (`user`).
 */
export function blocoDeEstrategiaParaAgente(estrategia: EstrategiaDoLead): string {
  const partes: string[] = [
    "Estratégia de abordagem definida para este lead (siga o ângulo):",
    `Cenário: ${estrategia.cenario}`,
    `Ângulo: ${estrategia.angulo}`,
  ];
  if (estrategia.ganchos.length > 0) {
    partes.push("Ganchos:", ...estrategia.ganchos.map((g) => `- ${g}`));
  }
  // Sem as objeções: servem à conversa, não à primeira mensagem. Teto de 900
  // para a instrução não crescer sem limite.
  const texto = partes.join("\n");
  return texto.length > MAX_BLOCO_ESTRATEGIA ? texto.slice(0, MAX_BLOCO_ESTRATEGIA) : texto;
}

/**
 * A instrução da abordagem fria: a do operador + a moldura que proíbe
 * inventar preenchimento. Fonte única — worker e prévia usam a mesma, ou o
 * par (tela × ferramenta) deixa de concordar.
 *
 * `estrategia` (B1) soma o bloco de ângulo ao FIM. Ausente/nula, a saída é byte
 * a byte a de antes — é o que permite o par medir sem ruído quando não há
 * estratégia.
 *
 * `soCumprimenta` é o modo "saída na 2ª mensagem" da campanha (`exit_offer`
 * diferente de `first_message`): a primeira mensagem só cumprimenta e confirma
 * a empresa. A frase entra logo depois dos critérios, no mesmo lugar em que o
 * worker a punha antes de a prévia e o envio dividirem esta função.
 * Nesse modo nem a estratégia nem a auditoria entram (a estratégia é ângulo de
 * venda): é a definição do modo na spec do #3091, mantida pelo doc 170 = B. Os
 * chamadores tiram a auditoria dos dados com o mesmo booleano.
 */
export function instrucaoDeAbordagemFria(
  instruction: string,
  qualification: string,
  voz?: string,
  estrategia?: EstrategiaDoLead | null,
  soCumprimenta = false,
): string {
  const base =
    `${instruction}\nFaça uma primeira abordagem curta e transparente. ` +
    `Os dados vieram de pesquisa pública, não de um formulário preenchido pela pessoa. ` +
    `Não invente familiaridade, resultados ou interesse. Uma pergunta por vez. ` +
    `Critérios a confirmar durante a conversa: ${qualification}` +
    (soCumprimenta
      ? "\nEsta primeira mensagem NÃO apresenta serviço, preço nem proposta: só cumprimenta e confirma se falou com a empresa certa."
      : "");
  // Voz do vendedor (settings da org): some à moldura, nunca aos dados.
  // Vazia = byte a byte igual ao sem-voz (o par tela×ferramenta não sente).
  const comVoz = voz ? `${base}\n${voz}` : base;
  if (!estrategia || soCumprimenta) return comVoz;
  return `${comVoz}\n${blocoDeEstrategiaParaAgente(estrategia)}`;
}

/**
 * Linha a linha para `gerarAbordagemDeFormulario`: a identificação da empresa
 * (`Empresa`, `Segmento`, `Endereço`, `Site`), **todos** os sinais que a
 * descoberta já tinha e o prompt não recebia (`Ficha do Google` com nota e
 * NÚMERO de avaliações, `Redes` com o nome de cada rede, `Telefone` com
 * celular/fixo) e, quando há veredito medido, `Auditoria` e `Detalhe` +
 * `Rascunho de abordagem` quando a tela guardou uma prévia válida.
 *
 * Fonte única — worker e prévia bebem daqui. Era aqui que o #4459 doía: a
 * descoberta trazia cinco sinais e o prompt recebia a nota nua, as URLs cruas e
 * o veredito do site. Numa empresa sem site sobrava "não tem site", e a
 * mensagem saía igual à da empresa seguinte.
 */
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
  previa?: PreviaSalva | null,
): Record<string, string> {
  const dados: Record<string, string> = {
    Empresa: data.name,
    Segmento: data.category ?? "",
    Endereço: data.address ?? "",
    Site: data.website ?? "",
    // Cada linha traz a ORIGEM no próprio rótulo (`Ficha do Google`, `Redes`,
    // `Telefone`) e só existe quando o fato foi coletado — ausência não vira
    // "sem avaliações", que seria afirmação sobre o mundo, não sobre o nosso
    // dado (ver `sinais-da-empresa.ts`).
    ...sinaisDaEmpresa(data),
  };
  // Só o DEFINITIVO E MEDIDO é citável (`citavelNoArgumento`) — e com a data,
  // nunca "agora": o envio pode sair dias depois da medição, e "agora"
  // envelhece em mentira. `falta-*` fica de fora mesmo em veredito antigo: item
  // de checklist é melhoria e já tem morada própria na ficha da tela (#3723).
  if (site && citavelNoArgumento(site)) {
    const problemas = problemasMedidos(site.problemas).map((p) => descreverProblema(p)).filter(Boolean);
    const dataMedicao = site.verificado_em.slice(0, 10).split("-").reverse().join("/");
    dados["Audit"] =
      `${ROTULOS_DA_CLASSE[site.classe]} (verificado em ${dataMedicao})` +
      (problemas.length > 0 ? ` — ${problemas.slice(0, 3).join("; ")}` : "");
    if (site.conteudo_resumo) dados["Detalhe"] = site.conteudo_resumo;
  }
  // A PRÉVIA guardada (pelo botão ou pelo preparo automático — nem sempre lida por
  // alguém). Vai como DADO — dentro da cerca de nonce, nunca como instrução — e com teto próprio
  // em `formatarDados` (1200, não os 500 dos outros campos).
  if (previa?.texto) dados["Rascunho de abordagem"] = previa.texto;
  return dados;
}
