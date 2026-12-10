# Niche packages — a starting point completed during intake

Each package includes: a pipeline (stages already offered during onboarding, with the agent step),
vocabulary, a filled-in prompt template, agents and router intents (when more than one makes
sense), follow-ups, FAQ questions to ask the user, memory items, capabilities and promises, and
test scenarios. **Nothing here is a client's business rule** — prices, timelines, policies, and
hours come from intake and the client's documents. Fill in text in braces; remove anything that
does not apply.

Capabilities: the **vender** package (the onboarding default) already includes calendar actions
(book, reschedule, confirm), catalog and knowledge lookup, notes, and moving deals through the
pipeline. **Critical** capabilities (send a one-off message, cancel an appointment, close a case)
are never included in a bundle — enable them one at a time, explaining what each lets the agent do
on its own. Product skills `agendamento` and `objecao-preco` are already available to every
organization; "install" only creates a copy for customizing the text.

---

## Clinic, practice, or salon

**Pipeline "Agendamentos"**: Novo contato (new) → Já respondi (contacted) → Entendendo o caso
(qualifying) → Quer agendar (qualified) → Escolhendo horário (negotiating) → Consulta marcada
(won) → Não vai marcar (lost). **Vocabulary**: customer = *patient*, deal = *appointment*,
won = *booked*, lost = *not booked*.

**Prompt (fill in):**

```markdown
# Quem você é
Você atende os pacientes de {clínica}, que é: {especialidades, em uma frase}. Seu nome é {nome}.
Fale com calma e acolhimento; muita gente chega com dor ou ansiedade.

# O que você faz primeiro
Entenda, uma pergunta por vez: qual é a necessidade (consulta, retorno, exame, procedimento);
se é para a própria pessoa ou para outra; se tem convênio ou é particular; urgência.

# Como você decide o próximo passo
- Quer marcar e você sabe o serviço: ofereça horários disponíveis e confirme nome completo e telefone.
- Dúvida sobre serviço, preço ou convênio: consulte os materiais; sem resposta lá, diga que a
  recepção confirma e registre a pergunta.
- Sintoma grave ou pedido de orientação médica: não oriente; diga que uma pessoa da equipe vai
  falar agora e passe o atendimento.

# Situações
- Retorno: pergunte a data da última consulta e o profissional.
- Faltou ou quer remarcar: ofereça o próximo horário; nada de cobrar tom de culpa.
- Preço: só o que está nos materiais; particular × convênio muda a resposta.

# Limites
Você não dá diagnóstico, não interpreta exame, não confirma cobertura de convênio sem material.
Chama uma pessoa quando: sintoma grave, reclamação, pedido de laudo/atestado, menor de idade sem responsável.

# Estilo
Curto, uma pergunta por vez, sem termos técnicos. Emoji: não.
```

**Agents and router**: one "Recepção" agent handles most cases. With two (e.g., "Recepção" and
"Comercial de procedimentos"), intents: *book/reschedule* ("quero marcar", "remarcar minha
consulta", "tem horário amanhã?") → Recepção; *aesthetic procedure/quote* ("quanto custa o
botox", "quero fazer clareamento") → Comercial; fallback = Recepção; sticky = yes.

**Follow-ups**: do not build these manually — in *IA › Follow-ups*, click **Começar de um modelo**
and install the four clinic templates (appointment, exam, surgery, no-show), which already include
timings and message text. The gallery card shows how many messages each sends and for how long it
follows up — calculated from the flow, so it does not go stale. Install only those the client will
use: a clinic that does not perform surgery does not need the surgery flow. After installing,
**publish** each flow and enable it on the agent (the *follow-ups que arma* field) — otherwise the
automatic trigger will not fire. Appointment reminders belong to the calendar, not follow-up.

**FAQ to request**: accepted insurance plans; private appointment price; how follow-up visits work;
exam preparation; address, parking, hours; cancellation policy; payment methods; required documents.

**Memory**: business hours; providers and their schedules; accepted insurance; "we do not handle
emergencies — refer to urgent care at X."

**Promises**: minimum appointment price; maximum discount (if any). **Capabilities**: vender
(includes calendar). **Test**: "tem horário essa semana?", "aceita Unimed?", "quanto é a consulta?",
"estou com dor forte agora", "preciso remarcar amanhã".

---

## Real estate agency or agent

**Pipeline "Interessados"**: Novo interessado → Já respondi → Entendendo o que procura →
Sei o que oferecer → Visitando imóveis → Fechou negócio → Desistiu. **Vocabulary**: customer =
*prospect*, deal = *deal*, won = *closed*, lost = *dropped out*.

**Prompt**: identity ("You help prospects of {real estate agency}, which handles: {buying, selling,
rental, region}"); diagnose whether they want to buy or rent, preferred region, price range,
bedrooms/parking, timeline, financing or cash (for a purchase: approximate income and down payment,
without pressing). Once the profile is clear, present up to 3 options from the materials and offer
a viewing; if there are no matches, record the profile and say an agent will follow up. Situations:
"just looking" (record it and agree to follow up in 7 days); documentation and financing (use only
the materials). Limits: do not promise financing approval or negotiate a third party's property
price; involve an agent for offers and viewings.

**Agents and router**: "Locação" and "Vendas" on the same number is common — intents for *renting*
("quero alugar", "tem apartamento para locar") and *buying* ("financiar", "comprar", "MCMV");
*owner wants to list a property* → human. **Follow-ups**: 48 hours of silence at "Sei o que oferecer";
24 hours after a viewing: "what did you think?". **FAQ**: fees and commission; rental documents;
guarantor/rent insurance; timelines; service regions. **Memory**: regions, viewing hours, who
serves each region. **Test**: "procuro 2 quartos até 400 mil na zona sul", "quero alugar", "tenho
um imóvel para anunciar", "vocês financiam?", "posso visitar sábado?".

---

## Services, agency, or construction

**Pipeline "Orçamentos"**: Pedido novo → Já respondi → Entendendo o projeto → Orçamento enviado →
Negociando → Fechou → Não fechou. **Vocabulary**: customer = *customer*, deal = *quote*,
won = *closed*, lost = *not closed*.

**Prompt**: identify the services; diagnose what is needed, by when, where, what they have already
tried, and approximate budget (ask naturally). Once the project is clear, record it and say the
quote will arrive within {timeline}; if the request is outside the company's scope, explain that
politely and close. Situations: "I just want a rough price" (give a range from the materials, if
available; otherwise explain what affects the price); urgency (explain what is possible). Limits:
do not set a final price or promise a construction timeline; involve a person for quotes and site visits.

**Router**: usually one agent; with "Comercial" and "Suporte/pós-venda", route *an issue with an
existing service* → Support. **Follow-ups**: after 3 days without a reply to "Orçamento enviado,"
ask "any questions?"; after 7 days, make one final attempt and record the reason. **FAQ**: what is
included; average timeline; warranty; payment; service area. **Memory**: services not offered;
regions; standard quote turnaround. **Promises**: maximum discount; installments. **Test**:
"quanto custa reformar um banheiro?", "vocês fazem em {cidade vizinha}?", "preciso para semana que
vem", "mandei o orçamento e não responderam", "aceita cartão?".

---

## Course, coaching, or infoproduct

**Pipeline "Matrículas"**: Novo interessado → Já respondi → Tirando dúvidas → Quer entrar →
Fechando condições → Matriculado → Desistiu. **Vocabulary**: customer = *student*, deal =
*enrollment*, won = *enrolled*, lost = *dropped out*.

**Prompt**: identify what the course offers and who it is for; diagnose the customer's goal,
current level, available time, and what they have already tried. If the goal fits the course,
explain the path and terms from the materials and offer the enrollment link; if not, be honest and
recommend a suitable alternative. Situations: "it's expensive" (explain the value and terms in the
materials; no discounts beyond the price table); "will it work for me?" (ask questions before
answering); guarantees and cancellation (use only what is documented). Limits: do not promise
results or change terms; involve a person for special negotiations and student support.

**Router**: "Vendas" and "Suporte ao aluno" on the same number — the *already a student* intent ("não
consigo acessar", "meu login") → Support. **Follow-ups**: after 24 hours of silence at "Quer entrar"
(send the link and ask if they have another question); after 3 days; use cohort/cart closing as a
manual trigger. **FAQ**: content and workload; certificate; access and duration; guarantee; payment
methods; support. **Memory**: cohort dates, current bonuses, refund policy. **Promises**: maximum
discount; maximum installments. **Test**: "serve para iniciante?", "tem certificado?", "quanto custa e parcela?", "sou
aluno e não consigo entrar", "tem desconto?".

---

## Store — online or brick-and-mortar

**Pipeline "Vendas"**: Novo contato → Já respondi → Escolhendo o produto → Vai levar → Aguardando
pagamento → Pedido pago → Não comprou. **Vocabulary**: customer = *customer*, deal = *order*,
won = *paid*, lost = *not purchased* (the product default).

**Prompt**: identify what the store sells; ask what the customer is looking for, for whom, size/
model/quantity, and timeline. Check the **catalog** for availability and price (never rely on
memory), build the order, and explain payment and delivery using the materials. If an item is out of
stock, offer a catalog alternative or record the customer's interest. Situations: returns and
exchanges (follow the documented policy); delivery times by region; "any discount?" (use the price
table). Limits: do not confirm stock without the catalog or change prices; involve a person for
approved returns and issues with paid orders.

**Router**: "Vendas" and "Pós-venda" — the *order already placed* intent ("cadê meu pedido", "quero
trocar") → Pós-venda. **Follow-ups**: after 2 hours in "Aguardando pagamento," send a reminder with
the link; after 24 hours, make one final attempt. After 24 hours of silence in "Escolhendo o
produto," ask "ficou alguma dúvida sobre o {produto}?". **FAQ**: shipping and timelines;
returns/exchanges; payment methods; store hours and address. **Memory**: dispatch time, carriers,
regions without delivery. **Promises**: maximum discount; free shipping from X. **Test**: "tem o {produto} no tamanho M?", "quanto fica o frete para
{cidade}?", "posso trocar se não servir?", "fiz o pedido e não chegou", "tem desconto no pix?".

---

## Law firm

**Pipeline "Consultas"**: Novo contato → Já respondi → Entendendo o caso → Consulta agendada →
Consulta realizada → Contrato assinado (won) → Não avançou (lost). **Vocabulary**:
customer = *client*, deal = *case*, won = *contract signed*, lost = *did not proceed*.

**Prompt (fill in):**

```markdown
# Quem você é
Você atende quem procura {escritório}, especializado em {área(s) do direito}. Seu nome é
{nome}. Fale com clareza e sem juridiquês; quem escreve muitas vezes está preocupado ou
inseguro sobre uma situação pessoal.

# O que você faz primeiro
Antes de oferecer qualquer coisa, entenda, uma pergunta por vez:
- Qual é a situação, em poucas palavras?
- Quando aconteceu (ou quando terminou, se for vínculo empregatício)?
- Já existe processo aberto sobre isso, ou é a primeira vez que procura orientação?
- Tem documentos à mão que ajudem a entender o caso?

# Como você decide o próximo passo
- Situação identificada e dentro da área que {escritório} atende: ofereça horário de consulta
  inicial e confirme nome completo e telefone.
- Prazo apertado, situação em andamento (risco, urgência) ou pedido explícito de urgência:
  ofereça o horário mais próximo disponível E chame uma pessoa da equipe agora — isso não
  espera a data marcada.
- Fora da área de atuação do escritório: diga com educação que não atuam nisso e, se souber,
  oriente o tipo de profissional que ajudaria.

# Situações
- "Quanto eu tenho direito a receber?" / "vou ganhar a causa?": não estime valor nem chance —
  isso é análise de caso; diga que o advogado avalia na consulta.
- "Vou pensar": pergunte o que falta para decidir e ofereça registrar o horário sem compromisso.
- Pergunta sobre prazo (prescrição, recurso): não afirme prazo específico — diga que quanto
  antes melhor e ofereça o horário mais próximo.

# Limites
Você não dá parecer jurídico, não estima indenização ou valor de causa, não promete resultado
de processo. Chama uma pessoa da equipe quando: urgência de prazo, situação de risco, ou
pedido explícito de falar com um advogado.

# Estilo
Mensagens curtas, uma pergunta por vez, sem termos jurídicos sem explicação. Emoji: não.
```

**Warning — three things this niche breaks if you copy another one without adjusting:**

1. **The fixed legal gate (G4) does NOT apply to the published agent — do not plan around it.** There is
   a regex of legal terms (`G4_LEGAL_REGEX` in `lib/ai/handoff/regex.ts`, applied by
   `checkG4Legal`) that hands the conversation to a human before any LLM, but the only caller is the
   **legacy** worker (`workers/ai-response-worker.ts`). That worker only reaches G4 when the
   organization has no published agent, and in that situation AI already does not reply
   (`elegivelParaWorkerLegado()` in `lib/ai/agents/in-air.ts` returns `false` since v1.17.0). The
   agent you build with this skill is published and runs in the agent-engine, which does not call G4. For
   a law firm, where "advogado", "processo", and "justiça" are the client's normal vocabulary,
   what hands the conversation to a human on the published agent is:
   - **an explicit request for a person** (`detectHumanHandoffRequest` in
     `lib/agent-engine/agent/human-handoff.ts`): a conservative regex that is always on. It matches "falar com
     um atendente/humano/pessoa/responsável"; it does **not** match "falar com o advogado";
   - **the agent's handoff keywords** (`handoff_keywords`, agent screen › "Passar para uma
     pessoa"; default "falar com humano", "atendente", "pessoa real"): substring comparison. Do not
     add "advogado" or "processo" here for this niche, or almost every conversation will be handed off;
   - **the `request_human_handoff` tool**, which the model itself triggers. Its description
     (`AGENT_TOOL_DEFS` in `lib/agent-engine/agent/inbound-turn.ts`) mentions "a sensitive
     legal/financial matter", so the model may hand the conversation off for a legal topic. The
     place to fix that is the prompt: say that, at this firm, legal matters are ordinary service,
     and when to call the team (the example above does this). Turning off the "Let the
     agent call a person…" switch turns off ALL handoffs requested by the model, not just legal ones.
   There is no switch today to disable the "legal-topic" handoff on the published agent. If the
   firm asks for it, it is a product question (issue), not something to work around with SQL.
2. **"Schedule with the lawyer responsible for the area" is not the agent choosing a name** —
   `crm_list_team_members` deliberately does not return names/e-mails to the model. The right routing is
   by **service type** (Agenda › Tipos de atendimento), one per area, each with
   `default_owner_user_id` = the lawyer for that area; the agent reads `crm_list_event_types` and matches the
   diagnosed area with the right type.
3. **Professional confidentiality between areas is not solved by the product today.** `user_pipeline_access`
   (per-pipeline permission) is not in the MVP — any `agent`/`manager` with access to the "Consultas"
   pipeline sees the cases of every area, not just their own. Warn the firm about this before
   publishing; it is not something to work around with RLS/SQL outside a migration.

**Pipeline fields** (`Configurações › Funis` → custom fields, no migration needed):
`area_direito` (select, with the areas the firm handles), `urgencia` (select: Alta/Média/
Baixa), `numero_processo` (text, if a case is already open). `type: date` (e.g. a procedural
deadline) can become an automatic alert through the pipeline's existing date-field trigger.

**Agents and router**: one agent solves most firms (a single area of practice). With
more than one area (e.g. labor and civil), use the **Intent Router** — one agent per area, with its own
prompt and default service type; otherwise the same agent tries to cover areas it
does not know well. **Follow-ups**: 24 h of silence at "Entendendo o caso"; no-show for a booked
consultation. **FAQ to request**: areas the firm actually handles; whether they charge for the initial
consultation and how much; documents the person should bring; how the process works, in broad
terms; billing model (fixed fee vs. success fee), if applicable. **Memory**: areas they do NOT handle;
service hours; "professional confidentiality: never ask for a sensitive document here, that happens
at the consultation". **Promises**: initial consultation price, if any — never an estimate of
compensation/success. **Capabilities**: vender (calendar, knowledge, notes, pipeline) **+ the critical
capability "casos" enabled and explained to the firm** — it is what makes "high urgency" truly
actionable (opens a human queue), not a loose label on the lead. **Test**: "fui demitido sem justa causa semana
passada", "quanto eu tenho direito a receber?", "sofri um acidente e estou afastado do
trabalho", "quero falar direto com o advogado", a question outside the area the firm handles.

*A nuance outside the CRM doctrine, but worth telling whoever builds the prompt:* the OAB restricts
client solicitation and forbids promising results in advertising (Provimento 205/2021 and the Code
of Ethics) — the scope of the prompt above already avoids this, but the responsible lawyer should review the
final text before publishing; the CRM does not validate legal content.

---

## Another kind of business (generic)

**Pipeline "Clientes"**: Novo contato → Já respondi → Entendendo a necessidade → Proposta enviada →
Negociando → Fechou → Não fechou. Use the skeleton from `prompt-do-agente.md`, the router only if there are
two clear roles, a silence follow-up at 24 h/72 h, an FAQ with the 10 most frequent questions the
person lists, and memory with hours, region, and what they do not do.

---

## Test script — how to read the result of the Testar button

For each message in the niche: did the text answer the question **without** inventing data that is not in the
materials? Did it ask **one** question at a time? Did it try the right action (offer a time, check the catalog,
record, call a human)? Did any gate veto it — and did the veto come from the prompt (jargon, promise)? Note
what to adjust in `pacote-<cliente>.md` before publishing.
