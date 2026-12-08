/** workers/voice-agent/audioSocketBridge.ts */

import WebSocket from "ws";
import type { Socket } from "node:net";
import { pcm16ToUlaw, ulawToPcm16 } from "@/lib/voip/ulaw";
import { addResponseUsage, emptyUsage, type SessionUsage } from "./uso-da-sessao";
import { turnWait } from "./espera-da-vez";

import type { VoiceCalendar, VoicePreparation } from "./agenda-da-voz";



const REALTIME_MODEL_FALLBACK = process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime";


const WAIT_OF_TIME = turnWait(process.env.VOICE_VAD_EAGERNESS);

const FRAME_TYPE = { HANGUP: 0x00, UUID: 0x01, DTMF: 0x03, AUDIO: 0x10 } as const;





const CLOSE_CALL_TOOL_NAME = "encerrar_chamada";
const QUERY_KNOWLEDGE_TOOL_NAME = "consultar_conhecimento";





const LIST_TYPES_TOOL_NAME = "listar_tipos_de_atendimento";
const FIND_SCHEDULE_TOOL_NAME = "achar_horario_livre";
const LIST_APPOINTMENTS_TOOL_NAME = "listar_compromissos";
const PREPARE_APPOINTMENT_TOOL_NAME = "preparar_agendamento";
const CONFIRM_APPOINTMENT_TOOL_NAME = "confirmar_agendamento";


const NAMES_OF_CALENDAR: ReadonlySet<string> = new Set([
  LIST_TYPES_TOOL_NAME,
  FIND_SCHEDULE_TOOL_NAME,
  LIST_APPOINTMENTS_TOOL_NAME,
  PREPARE_APPOINTMENT_TOOL_NAME,
  CONFIRM_APPOINTMENT_TOOL_NAME,
]);


const INSTRUCTION_CLOSE_CALL = `

When the conversation reaches a natural conclusion (the customer said goodbye, the
subject was resolved, or there's nothing else to handle), say the goodbye out
loud and, in the same reply, call the function "${CLOSE_CALL_TOOL_NAME}"
to hang up the call. Don't call it before you finish saying the goodbye.

When the customer asks something specific about the company (price, policy,
hours, procedure, catalog) that you're not sure about, call the function
"${QUERY_KNOWLEDGE_TOOL_NAME}" with the question before replying — don't
make it up. If the search finds nothing, say you'll check and get back, don't
state a fact without a source.`;





const INSTRUCTION_SPEECH_FIRST = `

This is a call the customer made to the company, and you just answered.
Speak first, without waiting for the customer: greet them and introduce yourself in one short
sentence, the way your instructions above ask, and ask how you can help.`;





const INSTRUCTION_CALENDAR = `

On this call you also take care of the company's calendar. Before offering a
time, call "${FIND_SCHEDULE_TOOL_NAME}" — never offer a time that didn't
come from the tool, and since you don't know today's date use the
dias_a_frente field instead of making up dates. To book, call
"${PREPARE_APPOINTMENT_TOOL_NAME}" with the agreed type and time; it
returns a short summary with day and time. Read that summary out loud and
ASK whether you can confirm. Only call "${CONFIRM_APPOINTMENT_TOOL_NAME}"
after the person says yes, passing the code that came from the preparation — don't say the
code out loud, it's for the tool. Never say it's booked before
the confirmation comes back with the time. If the confirmation is refused, offer
the alternative times it brings and don't repeat the refused time. If the
person already has an appointment and wants another day, call the preparation with reschedule
turned on — it's the SAME appointment changing time.`;


const CALENDAR_TOOLS = [
  {
    type: "function" as const,
    name: LIST_TYPES_TOOL_NAME,
    description:
      "Lists the types of service the company books, with each one's duration. Use it before talking about times.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    type: "function" as const,
    name: FIND_SCHEDULE_TOOL_NAME,
    description:
      "Shows up to three free times for a type of service. Use it BEFORE offering any time to the person.",
    parameters: {
      type: "object",
      properties: {
        tipo: { type: "string", description: "the type of service, as it came back in listar_tipos_de_atendimento." },
        dias_a_frente: {
          type: "number",
          description: "how many days to look from today (default 7). Use it when there isn't a specific day.",
        },
        dia: { type: "string", description: "specific day, in YYYY-MM-DD, only when the person names the date." },
      },
      required: ["tipo"],
    },
  },
  {
    type: "function" as const,
    name: LIST_APPOINTMENTS_TOOL_NAME,
    description:
      "Lists the appointments this person already has booked. Use it before booking again or when they talk about an existing appointment.",
    parameters: {
      type: "object",
      properties: {
        dia: { type: "string", description: "specific day, in YYYY-MM-DD, only when the person names the date." },
      },
      required: [],
    },
  },
  {
    type: "function" as const,
    name: PREPARE_APPOINTMENT_TOOL_NAME,
    description:
      "Prepares the booking (or rescheduling) and returns a summary with day and time for you to READ to the person and ask whether you can confirm. It doesn't save anything on its own.",
    parameters: {
      type: "object",
      properties: {
        tipo: { type: "string", description: "the agreed service type." },
        hora: { type: "string", description: "the agreed time, like 14:00." },
        dias_a_frente: { type: "number", description: "how many days to look from today (default 7)." },
        dia: { type: "string", description: "specific day, in YYYY-MM-DD, only when the person names the date." },
        remarcar: { type: "boolean", description: "true when the person already has an appointment and wants to change its time." },
      },
      required: ["tipo", "hora"],
    },
  },
  {
    type: "function" as const,
    name: CONFIRM_APPOINTMENT_TOOL_NAME,
    description:
      "Confirms what was prepared and saves it on the calendar. Call it ONLY after the person says yes, with the code that came from the preparation.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "the code returned by preparar_agendamento." },
      },
      required: ["id"],
    },
  },
] as const;

export interface AudioSocketCallContext {
  callId: string;
  organizationId: string;
  agentInstructions: string;


  voice: string;

  voiceSpeed: number;

  voiceModel?: string;

  apiKey?: string;
  onTranscriptTurn: (turn: { speaker: "agent" | "customer"; text: string }) => void;
  onCallEnded: () => void;




  falaPrimeiro?: boolean;




  knowledgeSourceIdsPromise: Promise<string[]>;

  searchKnowledge: (question: string) => Promise<{
    trechos: Array<{ content: string; source_name?: string | null }>;
  }>;




  agenda?: VoiceCalendar;
}


function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readDays(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return undefined;
  const whole = Math.trunc(n);
  return whole >= 1 ? whole : undefined;
}


function buildFrame(type: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(3);
  header[0] = type;
  header.writeUInt16BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

const FRAME_MS = 20;
const FRAME_BYTES = 320;

export class AudioSocketCallBridge {
  private realtimeWs: WebSocket;
  private recvBuffer = Buffer.alloc(0);
  private isTalkspurtStart = true;
  private closed = false;


  private endCallRequested = false;




  private pendingFunctionCalls = new Map<string, string>();


  private agendaPendente = new Map<
    string,
    {
      operacao: VoicePreparation["operacao"];
      args: Record<string, unknown>;

      falasNoPreparo: number;
    }
  >();




  private falasDoCliente = 0;

  private agendaSeq = 0;





  private realtimeReady = false;
  private preOpenAudioBuffer: Buffer[] = [];



  private outboundQueue = Buffer.alloc(0);
  private pacerTimer: NodeJS.Timeout | null = null;

  private readonly realtimeModel: string;





  private uso: SessionUsage = emptyUsage();

  private erroDeAbertura: { message: string; status?: number } | null = null;


  usoDaSessao(): { modelo: string; uso: SessionUsage; erro: { message: string; status?: number } | null } {
    return { modelo: this.realtimeModel, uso: this.uso, erro: this.erroDeAbertura };
  }

  constructor(
    private socket: Socket,
    private ctx: AudioSocketCallContext,
  ) {
    this.realtimeModel = ctx.voiceModel ?? REALTIME_MODEL_FALLBACK;
    const apiKey = ctx.apiKey || process.env.OPENAI_API_KEY!;
    const realtimeUrl = `wss://api.openai.com/v1/realtime?model=${this.realtimeModel}`;
    this.realtimeWs = new WebSocket(realtimeUrl, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });



    this.socket.setNoDelay(true);

    this.setupSocket();
    this.setupRealtime();

    this.pacerTimer = setInterval(() => this.pumpOutboundQueue(), FRAME_MS);
  }


  private pumpOutboundQueue() {
    if (this.socket.destroyed) return;

    if (this.outboundQueue.length >= FRAME_BYTES) {
      const frame = this.outboundQueue.subarray(0, FRAME_BYTES);
      this.outboundQueue = this.outboundQueue.subarray(FRAME_BYTES);
      this.socket.write(buildFrame(FRAME_TYPE.AUDIO, frame));
      this.isTalkspurtStart = false;
      return;
    }



    if (!this.endCallRequested) return;
    if (this.outboundQueue.length > 0) {
      this.socket.write(buildFrame(FRAME_TYPE.AUDIO, this.outboundQueue));
      this.outboundQueue = Buffer.alloc(0);
      return;
    }
    this.handleEnd("the AI ended the call");
  }

  private setupSocket() {
    this.socket.on("data", (chunk) => {
      this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);
      this.drainFrames();
    });
    this.socket.on("close", () => this.handleEnd("socket fechado"));
    this.socket.on("error", (err) => console.error(`[audiosocket] call=${this.ctx.callId} erro no socket:`, err.message));
  }


  private drainFrames() {
    while (this.recvBuffer.length >= 3) {
      const type = this.recvBuffer[0];
      const len = this.recvBuffer.readUInt16BE(1);
      if (this.recvBuffer.length < 3 + len) return;

      const payload = this.recvBuffer.subarray(3, 3 + len);
      this.recvBuffer = this.recvBuffer.subarray(3 + len);

      if (type === FRAME_TYPE.AUDIO) {
        this.sendAudioToRealtime(pcm16ToUlaw(payload));
      } else if (type === FRAME_TYPE.HANGUP) {
        this.handleEnd("hangup frame");
      }


    }
  }

  private handleEnd(reason: string) {
    if (this.closed) return;
    this.closed = true;
    console.info(`[audiosocket] call=${this.ctx.callId} encerrando (${reason})`);
    this.ctx.onCallEnded();
    this.close();
  }

  private setupRealtime() {
    this.realtimeWs.on("open", async () => {


      const knowledgeSourceIds = await this.ctx.knowledgeSourceIdsPromise;

      console.info(`[realtime] call=${this.ctx.callId} websocket aberto, enviando session.update`);
      this.realtimeWs.send(
        JSON.stringify({
          type: "session.update",
          session: {
            type: "realtime",
            model: this.realtimeModel,
            output_modalities: ["audio"],
            instructions:
              this.ctx.agentInstructions +
              INSTRUCTION_CLOSE_CALL +
              (this.ctx.agenda ? INSTRUCTION_CALENDAR : "") +
              (this.ctx.falaPrimeiro ? INSTRUCTION_SPEECH_FIRST : ""),
            audio: {
              input: {
                format: { type: "audio/pcmu" },


                turn_detection: { type: "semantic_vad", eagerness: WAIT_OF_TIME },


                transcription: { model: "whisper-1", language: "pt" },
              },
              output: {
                format: { type: "audio/pcmu" },


                voice: this.ctx.voice,
                speed: this.ctx.voiceSpeed,
              },
            },
            tools: [
              {
                type: "function",
                name: CLOSE_CALL_TOOL_NAME,
                description:
                  "Ends the call. Use it after saying the final goodbye to the customer, when the conversation reached a natural conclusion.",
                parameters: { type: "object", properties: {}, required: [] },
              },
              ...(knowledgeSourceIds.length > 0
                ? [
                    {
                      type: "function" as const,
                      name: QUERY_KNOWLEDGE_TOOL_NAME,
                      description:
                        "Searches the company's knowledge base (documents, FAQ, policies, catalog) for a specific customer question. Use it before answering something that depends on company information you're not sure about.",
                      parameters: {
                        type: "object",
                        properties: {
                          pergunta: {
                            type: "string",
                            description: "The question or topic to search for in the knowledge base.",
                          },
                        },
                        required: ["pergunta"],
                      },
                    },
                  ]
                : []),

              ...(this.ctx.agenda ? CALENDAR_TOOLS : []),
            ],
            tool_choice: "auto",
          },
        }),
      );



      if (this.ctx.falaPrimeiro) {
        console.info(`[realtime] call=${this.ctx.callId} ligação recebida: IA abre a conversa`);
        this.realtimeWs.send(JSON.stringify({ type: "response.create" }));
      }


      this.realtimeReady = true;
      for (const chunk of this.preOpenAudioBuffer) {
        this.realtimeWs.send(JSON.stringify({ type: "input_audio_buffer.append", audio: chunk.toString("base64") }));
      }
      this.preOpenAudioBuffer = [];
    });

    this.realtimeWs.on("message", (raw) => {
      const event = JSON.parse(raw.toString());

      if (event.type !== "response.output_audio.delta") {
        console.info(`[realtime] call=${this.ctx.callId} evento: ${event.type}`);
      }

      switch (event.type) {
        case "response.created":
          this.isTalkspurtStart = true;
          break;
        case "response.output_audio.delta":
          this.sendAudioToAsterisk(Buffer.from(event.delta, "base64"));
          break;
        case "response.output_audio_transcript.done": {


          const narrationClose = new RegExp(CLOSE_CALL_TOOL_NAME, "i").test(event.transcript);
          if (narrationClose) {
            console.info(`[realtime] call=${this.ctx.callId} modelo narrou a function de encerrar em texto (fallback ativado)`);
            this.endCallRequested = true;
          }


          const transcriptLimpo = event.transcript
            .replace(new RegExp(`[\\(\\{][^)}]*${CLOSE_CALL_TOOL_NAME}[^)}]*[\\)\\}]`, "gi"), "")
            .replace(new RegExp(`functions?\\.${CLOSE_CALL_TOOL_NAME}`, "gi"), "")
            .trim();
          this.ctx.onTranscriptTurn({ speaker: "agent", text: transcriptLimpo });
          break;
        }


        case "input_audio_buffer.committed":
          this.falasDoCliente += 1;
          break;
        case "conversation.item.input_audio_transcription.completed":
          this.ctx.onTranscriptTurn({ speaker: "customer", text: event.transcript });
          break;
        case "response.output_item.added": {
          const item = event.item as { type?: string; call_id?: string; name?: string } | undefined;
          if (item?.type === "function_call" && item.call_id && item.name) {
            this.pendingFunctionCalls.set(item.call_id, item.name);
          }
          break;
        }
        case "response.function_call_arguments.done": {
          const name = this.pendingFunctionCalls.get(event.call_id);
          this.pendingFunctionCalls.delete(event.call_id);
          if (name === QUERY_KNOWLEDGE_TOOL_NAME) {
            void this.handleKnowledgeQuery(event.call_id, event.arguments);
          } else if (name !== undefined && NAMES_OF_CALENDAR.has(name)) {
            void this.handleAgendaCall(name, event.call_id, event.arguments);
          }
          break;
        }
        case "response.done": {
          this.uso = addResponseUsage(this.uso, event.response?.usage);
          const output = (event.response?.output ?? []) as Array<{ type?: string; name?: string }>;
          const pediuClose = output.some(
            (item) => item.type === "function_call" && item.name === CLOSE_CALL_TOOL_NAME,
          );
          if (pediuClose) {
            console.info(`[realtime] call=${this.ctx.callId} agente pediu pra encerrar a chamada`);
            this.endCallRequested = true;
          }
          break;
        }
        case "error":
          console.error(`[realtime] call=${this.ctx.callId} erro:`, JSON.stringify(event.error));
          break;
      }
    });

    this.realtimeWs.on("unexpected-response", (req, response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => {
        this.erroDeAbertura = {
          message: `handshake rejeitado: ${body}`.slice(0, 500),
          ...(typeof response.statusCode === "number" ? { status: response.statusCode } : {}),
        };
        console.error(`[realtime] call=${this.ctx.callId} handshake rejeitado, HTTP ${response.statusCode}: ${body}`);
      });
    });

    this.realtimeWs.on("close", (code, reason) => {
      console.info(`[realtime] call=${this.ctx.callId} ws fechado, code=${code} reason=${reason}`);
      this.handleEnd("openai ws fechado");
    });
  }

  private sendAudioToRealtime(ulawChunk: Buffer) {
    if (!this.realtimeReady) {
      this.preOpenAudioBuffer.push(ulawChunk);
      return;
    }
    if (this.realtimeWs.readyState !== WebSocket.OPEN) return;
    this.realtimeWs.send(
      JSON.stringify({ type: "input_audio_buffer.append", audio: ulawChunk.toString("base64") }),
    );
  }





  private async handleKnowledgeQuery(callId: string, argsJson: string) {
    let question = "";
    try {
      question = (JSON.parse(argsJson) as { pergunta?: string }).pergunta ?? "";
    } catch {

    }

    let output: string;
    try {
      const result = question.trim() === "" ? { trechos: [] } : await this.ctx.searchKnowledge(question);
      output =
        result.trechos.length > 0
          ? result.trechos.map((t) => `[${t.source_name ?? "material"}] ${t.content}`).join("\n\n")
          : "Nothing found in the knowledge base for this question -- reply with what you already know and don't make up facts.";
    } catch (err) {
      console.error(
        `[realtime] call=${this.ctx.callId} busca de conhecimento falhou:`,
        err instanceof Error ? err.message : err,
      );
      output = "The knowledge base is unavailable right now -- reply with what you already know and don't make up facts.";
    }

    this.responderFunctionCall(callId, output);
  }


  private responderFunctionCall(callId: string, output: string) {
    if (this.realtimeWs.readyState !== WebSocket.OPEN) return;
    this.realtimeWs.send(
      JSON.stringify({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: callId, output },
      }),
    );
    this.realtimeWs.send(JSON.stringify({ type: "response.create" }));
  }


  private async handleAgendaCall(name: string, callId: string, argsJson: string) {
    const calendar = this.ctx.agenda;
    if (!calendar) return;

    let args: Record<string, unknown> = {};
    try {
      const bruto = JSON.parse(argsJson) as unknown;
      if (bruto !== null && typeof bruto === "object") args = bruto as Record<string, unknown>;
    } catch {

    }

    let output: string;
    try {
      output = await this.executarAgenda(calendar, name, args);
    } catch (err) {
      console.error(
        `[realtime] call=${this.ctx.callId} agenda (${name}) falhou:`,
        err instanceof Error ? err.message : err,
      );
      output =
        "The calendar didn't respond right now. Say you'll check and ask the person to wait a moment.";
    }
    this.responderFunctionCall(callId, output);
  }


  private async executarAgenda(
    calendar: VoiceCalendar,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const typeLocal = readText(args.tipo);
    const day = readText(args.dia);
    const daysFront = readDays(args.dias_a_frente);

    switch (name) {
      case LIST_TYPES_TOOL_NAME:
        return calendar.listarTipos();

      case FIND_SCHEDULE_TOOL_NAME:
        return calendar.horariosLivres({
          tipo: typeLocal,
          ...(day !== "" ? { dia: day } : {}),
          ...(daysFront !== undefined ? { dias_a_frente: daysFront } : {}),
        });

      case LIST_APPOINTMENTS_TOOL_NAME:
        return calendar.listarCompromissos({ ...(day !== "" ? { dia: day } : {}) });

      case PREPARE_APPOINTMENT_TOOL_NAME: {
        const preparation = await calendar.preparar({
          tipo: typeLocal,
          hora: readText(args.hora),
          ...(day !== "" ? { dia: day } : {}),
          ...(daysFront !== undefined ? { dias_a_frente: daysFront } : {}),
          ...(args.remarcar === true ? { remarcar: true } : {}),
        });
        if ("recusa" in preparation) return preparation.recusa;

        const id = `prep-${++this.agendaSeq}`;
        this.agendaPendente.set(id, {
          operacao: preparation.operacao,
          args: preparation.args,
          falasNoPreparo: this.falasDoCliente,
        });
        return (
          `${preparation.resumo} Read this to the person and ask whether you can confirm; if they say yes, call "${CONFIRM_APPOINTMENT_TOOL_NAME}" with the code ${id} — don't say the code out loud.`
        );
      }

      case CONFIRM_APPOINTMENT_TOOL_NAME: {
        const id = readText(args.id);
        const pending = this.agendaPendente.get(id);
        if (!pending) {


          return "I don't have anything prepared with that code, and nothing was booked. I can look at the times again.";
        }
        if (this.falasDoCliente <= pending.falasNoPreparo) {


          return (
            `Nothing was booked: the person hasn't replied yet. Read the summary, ask whether you can confirm and only call "${CONFIRM_APPOINTMENT_TOOL_NAME}" after they say yes.`
          );
        }
        this.agendaPendente.delete(id);
        return calendar.executar(pending.operacao, pending.args);
      }

      default:
        return "I couldn't use the calendar right now. Say you'll check.";
    }
  }

  private outboundFramesLogged = false;


  private sendAudioToAsterisk(ulawChunk: Buffer) {
    if (!this.outboundFramesLogged) {
      this.outboundFramesLogged = true;
      console.info(`[audiosocket] call=${this.ctx.callId} primeiro trecho de resposta enfileirado (pacing a 20ms/frame)`);
    }
    this.outboundQueue = Buffer.concat([this.outboundQueue, ulawToPcm16(ulawChunk)]);
  }

  close() {
    if (this.pacerTimer) clearInterval(this.pacerTimer);

    this.agendaPendente.clear();
    this.realtimeWs.close();
    if (!this.socket.destroyed) this.socket.end();
  }
}
