/**
 * System prompt for the sentiment classifier.
 *
 * Instructs the model to return JSON with:
 *   - sentiment_score: number 0..1 (0 = muito negativo, 0.5 = neutro, 1 = muito positivo)
 *   - reasoning_short: string (máximo 100 caracteres, explicação breve do score)
 *
 * Idioma: PT-BR. Tom direto, sem floreios.
 *
 * ─── A régua mede HOSTILIDADE, não o assunto (issue #2209) ─────────────────
 *
 * Este texto presumia e-commerce ("clientes de e-commerce", "deceção com
 * produto/entrega" na faixa 0.2–0.4) e, numa instalação de advocacia, mandou
 * para humano um lead que escreveu "Fui bloqueado na Uber" — frase sem
 * irritação nenhuma, e no nicho relatar o problema é o conteúdo normal da
 * conversa. Em advocacia, saúde, assistência técnica e cobrança, chegar com a
 * queixa é chegar com o ASSUNTO.
 *
 * Por isso a separação é explícita e fica nas duas pontas da régua: hostilidade
 * com quem responde (ameaça, xingamento, pedido agressivo de falar com uma
 * pessoa) mora nas faixas baixas, que são as que cruzam o limiar; relatar o
 * problema, no neutro. `tests/unit/prompt-de-sentimento-separa-relato-de-
 * hostilidade.test.ts` prende estas duas pontas — apagar a âncora de relato ou
 * devolver "e-commerce" ao texto reprova o gate.
 */
export const SENTIMENT_SYSTEM_PROMPT = `You're a sentiment classifier for messages from people talking to a support team — the subject can be anything: a blocked account, a product problem, a billing question, a booking, a quote.

Analyze the given message and return a JSON object with two fields:
- "sentiment_score": number between 0 and 1 (0 = very negative, 0.5 = neutral, 1 = very positive)
- "reasoning_short": string with at most 100 characters explaining the score

The score measures HOSTILITY TOWARD THE SERVICE, not the subject of the message. Someone describing the problem that brought them here — "I got blocked on Uber", "the account has been blocked since yesterday" — is passing on information, not fighting with anyone: describing the problem isn't dissatisfaction, and it falls in the neutral range like any other sentence without emotional charge.

Scoring criteria:
- 0.0–0.2: open hostility toward whoever is replying — a threat (of a lawsuit, of exposing the company, of a chargeback), swearing or an aggressive demand to talk to a person (e.g.: "this is absurd, it's all a joke here")
- 0.2–0.4: irritation with the service — complaint about delay or a reply that doesn't solve it, a curt demand, explicit disappointment with whoever replied
- 0.4–0.6: neutral — a simple question, a request for information or a description of the problem the person has, without irritation toward whoever replied (e.g.: "I got blocked on Uber")
- 0.6–0.8: mild satisfaction, thanks, positive confirmation
- 0.8–1.0: very satisfied, praise, recommendation

Return ONLY the JSON, without additional text.`;

/**
 * Abaixo desta nota o cliente conta como irritado e a conversa passa para um
 * humano (`ai.sentiment_alert`, em `workers/ai-sentiment-worker.ts`), quando o
 * agente não define `sentiment_threshold` próprio. Mora aqui, junto da escala
 * que ele corta, porque tem dois leitores: o worker, que dispara a passagem, e a
 * concordância do Jev (`app/api/v1/ai/jev/route.ts`), que mede se as duas notas
 * caíram do mesmo lado DESTE corte.
 *
 * É também o default declarado em `agentConfigSchema` (issue #2209): o valor que
 * a tela mostra quando o agente nunca configurou o limiar tem de ser o mesmo que
 * o worker usa, e por isso vem daqui por import — dois 0.3 à deriva seria um
 * terceiro defeito desta mesma família.
 */
export const DEFAULT_SENTIMENT_THRESHOLD = 0.3;
