/**
 * OS QUATRO FOLLOW-UPS DE UMA CLÍNICA — consulta, exame, cirurgia e falta.
 *
 * São as quatro vezes em que um paciente some no meio do caminho, e cada uma
 * tem um relógio próprio: quem parou de responder no meio da marcação volta em
 * dias; quem está decidindo uma cirurgia volta em semanas, e cobrar esse em
 * dias é o jeito mais rápido de virar bloqueio. Por isso são quatro modelos e
 * não um com prazos configuráveis: o prazo É o modelo.
 *
 * ⚠️ TRÊS REGRAS QUE OS TEXTOS OBEDECEM, E QUE NÃO SÃO ESTILO:
 *
 * 1. **Nenhum texto nomeia doença, exame, especialidade ou procedimento.**
 *    "o exame que o médico pediu", nunca o nome do exame. Dado de saúde é dado
 *    pessoal SENSÍVEL (LGPD art. 11), e a mensagem aparece na tela de bloqueio
 *    do celular, às vezes lida por outra pessoa. O modo `text` do nó de ação não interpola nada
 *    — não há como um campo da ficha vazar para dentro da mensagem, e
 *    `modelos.test.ts` reprova texto com `{{` para que continue assim.
 * 2. **Nenhum texto promete horário, preço ou prazo clínico.** "posso ver os
 *    horários", nunca "tenho quinta às 14h": a mensagem é escrita hoje e enviada
 *    daqui a três semanas, e a agenda não é consultada para montá-la.
 * 3. **Nenhum texto nomeia a clínica.** Uma imagem serve todas as marcas
 *    (doutrina de marca própria); o nome do remetente já vai no canal.
 *
 * ⚠️ `cancel_on_reply: true` NOS QUATRO, e é a decisão de produto mais
 * importante deste arquivo. Respondeu qualquer coisa — "oi", "quem é?", "pode
 * ser quinta" — a inscrição é CANCELADA (`outcome='replied'`) e a conversa volta
 * para quem atende, agente ou humano. O contrário (o fluxo seguir roteando por
 * palavra-chave) põe um robô falando por cima de um paciente que acabou de
 * responder uma pergunta de saúde. Quem marca a consulta é o atendimento, que
 * tem a agenda na mão; o follow-up só existe para o silêncio.
 */
import type { ModeloDeFollowup } from "./tipos";
import { montarEscada } from "./escada";

const MIN_MS = 60_000;
const DIA_MS = 86_400_000;

/** Quem responde um follow-up está falando com o atendimento, não com o fluxo. */
const O_ATENDIMENTO_ASSUME = "The patient replied — the conversation is now with the support team.";

export const MODELOS_DE_CLINICA: readonly ModeloDeFollowup[] = [
  {
    id: "clinica-consulta-retomada",
    nicho: "clinica",
    nome: "Appointment · re-engage people who dropped off while booking",
    jornada: "Consultation",
    resumo:
      "The patient asked about a consultation, the conversation stopped before scheduling, and no one followed up.",
    oQueDispara: "A full day without the patient replying, with the appointment still open.",
    pedeEtapa: false,
    // `pause`: atendente assumiu a conversa, o follow-up espera. Não cancela —
    // se o atendimento não fechar a marcação, a escada continua de onde parou.
    handoffPolicy: "pause",
    gatilho: () => ({
      kind: "silence",
      params: { threshold_minutes: 24 * 60 },
      cancel_on_reply: true,
    }),
    grafo: montarEscada({
      prazoDeRespostaMs: 2 * DIA_MS,
      sim: { rotulo: "Wants to book", padrao: "quero" },
      notaDeResposta: O_ATENDIMENTO_ASSUME,
      toques: [
        {
          rotulo: "Resumes the booking",
          texto:
            "Hi! We were going to sort out the time of your appointment and the conversation stopped here. Want me to check what's still available?",
        },
        {
          esperaAntesMs: 2 * DIA_MS,
          rotulo: "Asks for the time of day",
          texto:
            "Just checking in again 🙂 If you still want to book, just tell me the best time of day for you — morning or afternoon — and I'll look for a slot.",
        },
        {
          esperaAntesMs: 4 * DIA_MS,
          rotulo: "Last touch",
          texto:
            "This is the last time I'll bring this up. If you want to pick up the booking, just reply anytime. If you'd rather leave it for later, that's fine too.",
        },
      ],
    }),
  },

  {
    id: "clinica-exame-marcar",
    nicho: "clinica",
    nome: "Test · book the test that was requested",
    jornada: "Exam",
    resumo:
      "The exam order went out and the patient still hasn't scheduled. The flow follows up for two weeks and then steps back.",
    oQueDispara: "The deal enters the pipeline stage you choose.",
    pedeEtapa: true,
    handoffPolicy: "pause",
    gatilho: ({ stageId }) => ({
      kind: "stage_change",
      params: { stage_id: stageId! },
      cancel_on_reply: true,
    }),
    grafo: montarEscada({
      prazoDeRespostaMs: 3 * DIA_MS,
      sim: { rotulo: "Wants to book", padrao: "quero" },
      notaDeResposta: O_ATENDIMENTO_ASSUME,
      toques: [
        {
          // Um dia de espera, e não zero: a etapa quase sempre muda DURANTE a
          // conversa, e mandar na mesma hora é falar por cima de quem atende.
          esperaAntesMs: DIA_MS,
          rotulo: "Offers to book",
          texto:
            "Hi! About the test that was requested: want me to check the available times for you? Reply here and I'll arrange it.",
        },
        {
          esperaAntesMs: 3 * DIA_MS,
          rotulo: "Asks for the time of day",
          texto:
            "You can still book your test. Tell me the time of day that works best — morning or afternoon — and I'll look for a date.",
        },
        {
          esperaAntesMs: 5 * DIA_MS,
          rotulo: "Closes and releases",
          texto:
            "Last reminder about the test 🙂 If you want to book, reply and I'll find a date. And if you've already done it elsewhere, let me know and I'll close this here.",
        },
      ],
    }),
  },

  {
    id: "clinica-cirurgia-decisao",
    nicho: "clinica",
    nome: "Surgery · follow up on the decision",
    jornada: "Surgery",
    resumo:
      "Whoever was evaluated and didn't schedule hasn't given up: they're deciding. The flow follows up for nearly three months, without pressuring.",
    oQueDispara: "The deal enters the pipeline stage you choose.",
    pedeEtapa: true,
    // `pause` também aqui: a decisão de uma cirurgia passa por conversa com
    // médico e família, e essa conversa é sempre humana. O fluxo espera.
    handoffPolicy: "pause",
    gatilho: ({ stageId }) => ({
      kind: "stage_change",
      params: { stage_id: stageId! },
      cancel_on_reply: true,
    }),
    grafo: montarEscada({
      prazoDeRespostaMs: 5 * DIA_MS,
      sim: { rotulo: "Quer retomar", padrao: "quero" },
      notaDeResposta: O_ATENDIMENTO_ASSUME,
      toques: [
        {
          esperaAntesMs: 3 * DIA_MS,
          rotulo: "Opens up for questions",
          texto:
            "Hi! I know this decision isn't simple and there's no rush at all on our side. Do you have any questions about what was discussed at the appointment? You can ask here.",
        },
        {
          esperaAntesMs: 10 * DIA_MS,
          rotulo: "Offers to review the terms",
          texto:
            "Checking in to see how you're thinking about it. If you want to go over the terms, the preparation or the possible dates again, message me and I'll explain everything calmly.",
        },
        {
          esperaAntesMs: 21 * DIA_MS,
          rotulo: "Convida a retomar",
          texto:
            "It's been a while since we talked about your case. If you want to pick it up again, reply here and I'll find a date with the team.",
        },
        {
          esperaAntesMs: 30 * DIA_MS,
          rotulo: "Leaves the door open",
          texto:
            "This is my last message about this — I don't want to bother you. If at any point you want to pick it up again, just write to me: your history stays with us.",
        },
      ],
    }),
  },

  {
    id: "clinica-falta-remarcar",
    nicho: "clinica",
    nome: "No-show · reschedule people who didn't come",
    jornada: "Missing",
    resumo:
      "The no-show was confirmed on the calendar and the slot opened up. The flow offers another date instead of letting the patient disappear.",
    oQueDispara: "Someone confirms on the calendar that the patient didn't show up.",
    pedeEtapa: false,
    handoffPolicy: "pause",
    gatilho: () => ({ kind: "appointment_no_show", cancel_on_reply: true }),
    grafo: montarEscada({
      prazoDeRespostaMs: 2 * DIA_MS,
      sim: { rotulo: "Wants to reschedule", padrao: "remarcar" },
      notaDeResposta: O_ATENDIMENTO_ASSUME,
      toques: [
        {
          // Duas horas, não na mesma hora: a confirmação da falta costuma ser
          // registrada logo depois do horário, e o paciente pode estar a
          // caminho, preso no trânsito ou resolvendo o que o fez faltar.
          esperaAntesMs: 120 * MIN_MS,
          rotulo: "Offers another date",
          texto:
            "Hi! I saw we didn't manage to meet at today's time. It happens 🙂 Want me to find another date for you?",
        },
        {
          esperaAntesMs: 2 * DIA_MS,
          rotulo: "Asks for day and time of day",
          texto:
            "I can fit you in at another time. Tell me the day of the week and the time of day that work best for you.",
        },
        {
          esperaAntesMs: 5 * DIA_MS,
          rotulo: "Closes the subject",
          texto:
            "If you still want to reschedule, just reply. After this one I'll stop reminding you, so I don't flood your inbox 🙂",
        },
      ],
    }),
  },
];
