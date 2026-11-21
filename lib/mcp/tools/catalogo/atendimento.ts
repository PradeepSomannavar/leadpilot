/** Capacidades de ATENDIMENTO — cliente, conversa, mensagem. */
import { declararTools } from "./tipos";

export const TOOLS_ATENDIMENTO = declararTools([
  // Medido contra a convenção que JÁ EXISTE, em `RISCOS`
  // (`lib/mcp/tools/pacotes.ts`) — nenhum rótulo novo inventado:
  {
    name: "crm_search_contacts",
    category: "read",
    rotulo: "Search for a client",
    explicacao:
      "Finds a client by name, phone, or email, so the agent knows who they're talking to before replying.",
    oQueToca: "Client records",
    risco: "seguro",
    pacotes: ["atender", "vender"],
  },
  {
    name: "crm_get_contact",
    category: "read",
    rotulo: "View client record",
    explicacao:
      "Opens a client's full profile: contact details, history, and how they reached the company.",
    oQueToca: "Client records",
    // Ver o bloco acima: mesma leitura, mesma conclusão (#2158).
    risco: "seguro",
    pacotes: ["atender", "vender"],
  },
  {
    name: "crm_propose_contact_field",
    category: "write",
    // SEM `description` aqui, e não por esquecimento: o catálogo perdeu esse
    // campo no `02d9acea` (eram 51 cópias que ninguém lia).
    rotulo: "Note down information the client provided",
    explicacao:
      "Stores the provided data for human review. The company can allow, in Settings › Conversation distribution, filling in an empty phone or an empty name. A name requires a real message from the contact themselves in this conversation; a different pre-existing name and email still wait for confirmation.",
    oQueToca: "Client records",
    // `atencao`, não `critico`: nada sai para o cliente, e os ÚNICOS dados que
    // entram na ficha por conta desta ferramenta são o telefone de um cadastro …
    risco: "atencao",
    // ⚠️ FORA de "atender", e a razão é o TETO — não o valor da capacidade.
    pacotes: ["vender"],
  },
  {
    name: "crm_list_conversations",
    category: "read",
    rotulo: "List conversations",
    explicacao:
      "Shows the ongoing conversations, who's handling each one, and each client's position in the waiting queue.",
    oQueToca: "Support",
    risco: "seguro",
    pacotes: ["atender", "escalar"],
  },
  {
    name: "crm_get_conversation",
    category: "read",
    rotulo: "View a conversation",
    explicacao:
      "Opens a conversation's details: who's handling it, labels applied, and how long the client has been waiting.",
    oQueToca: "Support",
    risco: "seguro",
    pacotes: ["atender", "escalar"],
  },
  {
    name: "crm_get_conversation_history",
    category: "read",
    rotulo: "Read the conversation history",
    explicacao:
      "Reads the messages already exchanged with the client, so the agent can reply without asking them to repeat what they already said.",
    oQueToca: "Support",
    risco: "seguro",
    pacotes: ["atender"],
  },
  {
    name: "crm_send_whatsapp_message",
    category: "write",
    rotulo: "Send WhatsApp message",
    explicacao:
      "Sends a WhatsApp message to the client. They really receive it, on their phone, and it can't be undone.",
    oQueToca: "Support",
    risco: "critico",
    pacotes: ["atender"],
  },
  {
    name: "crm_send_material",
    category: "write",
    rotulo: "Send company material",
    explicacao:
      "Sends company material already registered — PDF catalog, price list, spec sheet — as a document on WhatsApp, with the accompanying caption. The file comes from the registered material, not from a link: nothing is read or looked up by the AI.",
    oQueToca: "Support",
    // `critico` como `crm_send_whatsapp_message`: alcança o cliente de verdade e
    // não dá para desfazer.
    risco: "critico",
    // `atender` é a jornada do envio, e o pacote tem vaga para a crítica:
    pacotes: ["atender"],
  },
  {
    name: "crm_start_conversation_and_send",
    category: "write",
    rotulo: "Start a conversation with a new customer and send a message",
    explicacao:
      "Creates the customer's profile if it doesn't exist yet, opens a new conversation on the chosen WhatsApp number and sends them the first message — for real, on their phone.",
    oQueToca: "Support",
    risco: "critico",
    // Nasce para automação externa (ex.: prospecção que acabou de captar um
    // cliente novo), não para o agente conversacional em turno — por isso …
    pacotes: ["vender"],
    apenasHumano: true,
  },
  {
    name: "crm_create_conversation_draft",
    category: "write",
    rotulo: "Leave suggested text for the person to review",
    explicacao:
      "Stores a text coming from another system (ERP, form) in the conversation, for the person handling it to review and send. Nothing goes to the customer because of this action: the text appears in the reply field with the source notice, and only the click of whoever is handling it sends the message.",
    oQueToca: "Support",
    // `atencao`, não `critico`: a ação em si não alcança o cliente — ela prepara
    // uma sugestão que uma pessoa precisa confirmar.
    risco: "atencao",
    // "escalar", não "atender": o texto é deixado para uma PESSOA revisar e
    // enviar, que é a jornada "Passar para um humano".
    pacotes: ["escalar"],
  },
]);
