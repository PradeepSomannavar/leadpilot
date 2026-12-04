import { describe, expect, it } from "vitest";

import {
  comecaComPalavraDeSaida,
  ehOptOutProvavel,
  ehPedidoDeOptOut,
  semAssinaturaDaAtendente,
} from "@/lib/opt-out/deteccao";


const ASK_TO_SAIR = [
  "STOP",
  "stop",
  "PARAR",
  "Parar.",
  "sair",
  "SAIR!",
  "unsubscribe",
  "descadastrar",
  "pode parar de mandar mensagem",
  "para de me mandar isso",
  "pare de me enviar essas mensagens",
  "quero parar de receber",
  "não quero mais receber nada de vocês",
  "nao quero receber mais",
  "não me mande mais mensagens",

  "nao me mandem mais mensagens",
  "nao me ligue mais",
  "me tira dessa lista",
  "me remove da lista por favor",
  "pare de mandar essas fotos",
  "quero sair da lista",
  "me descadastra aí",
  "pode me remover da lista",
  "me retirar da lista",
  "me excluir da lista",
  "me apagar da lista",
  "gostaria de me remover da lista",
  "não entre mais em contato neste numero",
  "nao entre em contato comigo",
  "nao me contate mais",
  "nao me contacte mais",
  "nao me escreva mais",
  "nao me perturbe mais",
  "nao volte a entrar em contato",


  "Não me contate mais!",
  "por favor nao me contate mais",
  "nao me contatem mais",
  "nao me chame mais",
  "nao entrem mais em contato",
  "parem de entrar em contato comigo",
  "pare de entrar em contato",
  "nao entre mais em contato por aqui",
  "me tira da lista de transmissão",
  "me remove da lista de contatos",


  "quero sair da lista de transmissão",
  "sair da lista de contatos",
  "quero sair dessa lista de mensagens",


  "não me liga mais",
  "por favor não me liga mais",
  "minha filha, não me liga mais",
  "meu filho, não me liga mais",
  "meu querido, não me manda mais nada",


  "o senhor não me mande mais mensagem",
  "a senhora não me manda mais mensagem",
  "o sr não me mande mais mensagem",
  "a sra não me manda mais mensagem",

  // indicative, so there is nothing to separate — the exemption does not reach here.
  "meu filho não me contate mais",
  "vou bloquear o numero não me liga mais",
  "já cancelei o plano não me manda mais mensagem",
  "não tenho interesse nesse produto não me manda mais",
  "odeio esse spam não me manda mais",
  "vou denunciar essa empresa não me manda mais nada",

  "tu não me liga mais",


  "meu não me liga mais",
  "Meu não me manda mais nada",
];


const NOT_ASK_TO_SAIR = [
  "pare de mandar o pedido nesse endereco",
  "para de mandar a fatura por aqui",
  "nao me mande mais boletos",
  "nao me mande mais faturas por email",
  "nao me mandem mais cobrancas duplicadas",
  "nao me envie mais os produtos errados",

  "tem como parar a dor?",
  "dá pra parar o sangramento em casa?",
  "quero parar o tratamento por enquanto",
  "posso sair antes das 15h?",
  "preciso sair mais cedo da consulta",
  "vou ter que sair do trabalho pra ir aí",
  "o remédio fez a dor parar",

  "quero cancelar o pedido",
  "posso cancelar a consulta de amanhã?",
  "vocês vão parar no feriado?",
  "que horas vocês param de atender?",
  "quanto custa a assinatura anual?",
  "o valor da assinatura aumentou este mês",
  "quando vence a assinatura do meu plano?",
  "a assinatura renova sozinha ou preciso avisar?",

  "amanhã ele sairá do escritório e pararão as obras",
  "a obra pararia se chovesse",
  "remove o produto do carrinho",
  "tira meu nome do e-mail",
  "remove meu contato do grupo",
  "apaga a luz quando sair",
  "retire o item da sacola",
  "excluir minha conta do banco",
  "me tira uma duvida",
  "posso remover o produto",
  "retirei o pedido ontem",
  "vou remover o app",
  "tira da lista de espera",


  "nao vou poder entrar em contato hoje",
  "vou entrar em contato amanha",
  "quando voces vao entrar em contato?",
  "nao consegui entrar em contato ontem",
  "o dente nao incomoda mais",
  "o implante nao incomoda mais",
  "o carro nao liga mais",
  "meu celular nao liga mais",
  "o pix nao recebe mais",
  "meu filho nao fala mais comigo",
  "a caneta nao escreve mais",


  "a dor nao me incomoda mais",
  "a dor nao me perturba mais",
  "o convenio nao me recebe mais",
  "a doutora nao me escreve mais a receita",

  "vou parar de procurar outro dentista",
  "pode parar de falar da cirurgia?",
  "para de falar besteira kkk",

  "ja exclui do celular",
  "apaga do whatsapp aquela foto",
  "remove do sistema a consulta de amanha",
  "tira da base do dente",
  "remove da lista de desejos",
  "tira da lista de presentes",
  "me tira da lista de espera",
  "me tira da lista de presentes",
  "me remove da lista de desejos",
  "quero sair da lista de espera",
  "quero sair dessa lista de presentes",
  "sair da lista de desejos",
  "quero sair da lista de espera, pode ser?",
  "meu filho não me liga mais",
  "ele não me liga mais",
  "ela não me manda mais nada",
  "a doutora não me chama mais",
  "a minha equipe não me liga mais",
  "meu antigo chefe não me liga mais",

  "oi, meu filho não me liga mais",

  "nao entre em contato com meu marido, fale comigo",
  "nao entrem em contato por email, so whatsapp",
  "vou parar de entrar em contato com o fornecedor",
  "o medico nao entra mais em contato",

  "",
  "   ",
];

const SPANISH_ASK_TO_SAIR = [
  "BAJA",
  "Baja",
  "baja.",
  "darme de baja",
  "dar de baja la suscripcion",
  "quiero dar de baja la suscripcion",
  "deja de escribirme",
  "dejen de mandarme mensajes",
  "deja de enviarme promociones",
  "para de escribirme",
  "para de mandarme mensajes",
  "deja de escribirme por favor",
  "deja de escribir",
  "no quiero mas mensajes",
  "no quiero mas publicidad",
  "ya no quiero mas promociones",
  "no quiero mas nada de ustedes",


  "dame de baja",
  "denme de baja",

  "no me contacten mas",


  "no me manden mas mensajes",
  "no me escriban mas",
  "no me llamen mas",
  "no quiero que me contacten",
  "borrame de tus contactos",
  "eliminame de la base de datos",
  "salir",
  "SALIR",
  "Salir.",
  "no quiero recibir mas mensajes",
  "no quiero recibir más mensajes",
  "por favor no me escriban mas",
  "me desuscribo",
  "sacame de la lista",
];

const SPANISH_NOT_ASK = [


  "Doy de baja la pauta?",
  "che, la baja temporada nos mato las ventas",
  "necesito rebajar el precio",
  "Y el abuelo subiendo y bajando bolsones",
  "puedo cancelar el turno del martes?",

  "no quiero recibir la factura por aqui, manda por email",

  "sacame de la lista de espera",
  "voy a salir ahora",
  "puedo salir mas temprano?",
  "el pedido va a salir hoy?",
  "deja de mandar el pedido a esa direccion",
  "deja de cobrarme el envio",

  "no me manden mas cobros duplicados",
  "no me manden mas facturas por correo",
  "no me manden mas paquetes a esa direccion",
  "no me mande mas boletas, ya pague",
  "no me interesa",
  "no me interesa, gracias",
  "no me interesa ese plan, pero si el otro",
  "por ahora no me interesa, quizas el mes que viene",
  "no me interesa el seguro, quiero solo el producto",
  "la verdad no me interesa el precio, me interesa la calidad",
  "no me interesa pagar mas, hay algo mas barato?",
  "cuanto cuesta la suscripcion anual?",
  "la suscripcion se renueva sola?",
  "quiero saber el precio de la suscripcion",
];

const PT_PT_ASK_TO_SAIR = [

  "remova-me da lista",
  "removam-me da lista",
  "podem remover-me da lista",
  "retirem-me da lista de contactos",
  "eliminem-me da lista",
  "apaguem-me da lista de contactos",
  "excluam-me da lista de envios",
];

const PT_PT_NOT_ASK = [

  "o valor da subscrição aumentou este mês",
  "quanto custa a subscrição anual?",


  "vou remover o produto do carrinho",
  "remova-me a dúvida sobre o prazo de entrega",
  "podem remover a fatura duplicada do sistema",

  "removam-me da lista de espera",
  "remova-me da lista de desejos",


  "remova-me dos contatos do fornecedor",
];

const PT_PT_SCALE_WITHOUT_BLOCK = [
  "cancelar a subscrição",
  "quero cancelar a subscrição",
  "podem cancelar a subscrição, por favor",
  "cancela a subscrição",
  "posso cancelar a subscrição e voltar depois?",
];

const SIGNATURE_SCALE_WITHOUT_BLOCK = [
  "cancelar a assinatura",
  "quero cancelar a assinatura",
  "posso cancelar a assinatura e voltar depois?",
  "quero cancelar a assinatura da revista",
  "gostaria de cancelar minha assinatura por enquanto",
];

const SUBSCRIPTION_SCALE_WITHOUT_BLOCK = [
  "cancelar la suscripcion",
  "quiero cancelar la suscripcion",
  "puedo cancelar la suscripcion y volver despues?",
  "necesito cancelar mi suscripcion, como hago?",
];

describe("cancel PLAN scale without blocking — the two-faced word (#2886)", () => {
  for (const text of [...SIGNATURE_SCALE_WITHOUT_BLOCK, ...SUBSCRIPTION_SCALE_WITHOUT_BLOCK]) {
    it(`scale without blocking: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(false);
      expect(ehOptOutProvavel(text)).toBe(true);
    });
  }

  it("the COM object forms of communication continue to block at the same time", () => {


    for (const text of [
      "parar de me mandar",
      "sair da lista",
      "dar de baja la suscripcion",
      "quiero dar de baja la suscripcion",
      "quero cancelar a inscrição das mensagens",
    ]) {
      expect(ehPedidoDeOptOut(text), text).toBe(true);
    }
  });

  it("`cancelar` ALONE doesn't block or scale — it's a menu response (#4579)", () => {
    expect(ehPedidoDeOptOut("cancelar")).toBe(false);
    expect(ehOptOutProvavel("cancelar")).toBe(false);
  });
});

describe("Portuguese from Portugal — the vocabulary from issue #2343", () => {
  for (const text of PT_PT_ASK_TO_SAIR) {
    it(`bloqueia: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(true);
    });
  }

  for (const text of PT_PT_NOT_ASK) {
    it(`DOES NOT block: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(false);
    });
  }

  for (const text of PT_PT_SCALE_WITHOUT_BLOCK) {
    it(`scale without blocking: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(false);
      expect(ehOptOutProvavel(text)).toBe(true);
    });
  }

  it("Brazil continues to be valid byte for byte — the rule here does not change", () => {

    for (const text of ASK_TO_SAIR) {
      expect(ehPedidoDeOptOut(text), text).toBe(true);
    }
    for (const text of NOT_ASK_TO_SAIR) {
      expect(ehPedidoDeOptOut(text), text).toBe(false);
    }
  });
});

describe("Spanish — the word the worksheet asks for", () => {
  for (const text of SPANISH_ASK_TO_SAIR) {
    it(`bloqueia: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(true);
    });
  }

  for (const text of SPANISH_NOT_ASK) {
    it(`DOES NOT block: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(false);
    });
  }
});

describe("the negative side also cannot CLIMB, not only does it not block", () => {
  for (const text of [...SPANISH_NOT_ASK, ...NOT_ASK_TO_SAIR, ...PT_PT_NOT_ASK]) {
    it(`does not scale to human: ${text}`, () => {
      expect(ehOptOutProvavel(text), text).toBe(false);
    });
  }
});

describe("Spanish — the ambiguous, which did not exist", () => {
  it.each([
    "déjame en paz",
    "déjenme en paz",
    "ya te dije que no me interesa",
    "ya no me interesa",
    "no me interesa mas",
    "ya no me interesa nada de esto",
    "basta ya",
    "ya basta con esto",
    "no me molesten",
  ])("recognizes the ambiguous signal: %s", (text) => {
    expect(ehOptOutProvavel(text)).toBe(true);
  });

  it("the ambiguous in Spanish also does NOT authorize blocking by itself", () => {
    expect(ehOptOutProvavel("déjame en paz")).toBe(true);
    expect(ehPedidoDeOptOut("déjame en paz")).toBe(false);
  });
});

describe("ehPedidoDeOptOut — UNEQUIVOCAL request, which authorizes blocking", () => {
  it.each(ASK_TO_SAIR)("respects the request: %s", (text) => {
    expect(ehPedidoDeOptOut(text), `deveria ter reconhecido "${text}"`).toBe(true);
  });

  it.each(NOT_ASK_TO_SAIR)("doesn't block anyone who didn't ask: %s", (text) => {
    expect(ehPedidoDeOptOut(text), `bloquearia "${text}" sem pedido`).toBe(false);
  });

  it("missing text is not asking for anything", () => {
    expect(ehPedidoDeOptOut(null)).toBe(false);
    expect(ehPedidoDeOptOut(undefined)).toBe(false);
  });

  it("the word needs to be ALONE to be valid on its own", () => {
    expect(ehPedidoDeOptOut("parar")).toBe(true);
    expect(ehPedidoDeOptOut("tem como parar a dor?")).toBe(false);
  });

  it("canceling alone is not the answer; Can't cancel ONE THING either", () => {


    expect(ehPedidoDeOptOut("cancelar")).toBe(false);
    expect(ehPedidoDeOptOut("quero cancelar o pedido")).toBe(false);
  });
});

describe("ehOptOutProbable — adds the ambiguous, to stop responding and escalate", () => {
  it("every unambiguous request is also likely", () => {
    for (const text of ASK_TO_SAIR) {
      expect(ehOptOutProvavel(text), text).toBe(true);
    }
  });

  it.each(["me deixa em paz", "já disse que não quero", "para com isso"])(
    "recognizes the ambiguous signal: %s",
    (text) => {
      expect(ehOptOutProvavel(text)).toBe(true);
    },
  );

  it("the ambiguous does NOT authorize blocking by itself", () => {


    expect(ehOptOutProvavel("me deixa em paz")).toBe(true);
    expect(ehPedidoDeOptOut("me deixa em paz")).toBe(false);
  });

  it("Don't confuse changing channels with unsubscribing", () => {

    expect(ehPedidoDeOptOut("não quero receber ligação, só whatsapp")).toBe(false);
    expect(ehOptOutProvavel("não quero receber ligação, prefiro mensagem")).toBe(false);
  });
});

describe("the agent runtime uses the SAME rule as ingestion", () => {
  it("'stop receiving' is likely opt-out — the old runtime rule didn't work", async () => {
    const { detectAmbiguousOptOut } = await import("@/lib/agent-engine/agent/human-handoff");
    expect(detectAmbiguousOptOut("parar de receber")).toBe(true);
    expect(detectAmbiguousOptOut("pare de me mandar mensagem")).toBe(true);
  });

  it("'is there a way to stop the pain?' It's NOT an opt-out — it's the false positive that prompted the repair", async () => {
    const { detectAmbiguousOptOut } = await import("@/lib/agent-engine/agent/human-handoff");
    expect(detectAmbiguousOptOut("tem como parar a dor?")).toBe(false);
    expect(detectAmbiguousOptOut("posso sair antes das 15h?")).toBe(false);
  });
});


describe("beginsComPalavraDeSaida — which sentence the customer reads when the AI leaves the field", () => {
  it("'Stop is not here' begins with the exit word — the case measured in production", () => {
    expect(comecaComPalavraDeSaida("Parar não é daqui")).toBe(true);

    expect(ehPedidoDeOptOut("Parar não é daqui")).toBe(false);
  });

  it("the words that the approaches footer offers, in any box and with punctuation", () => {
    for (const t of ["PARAR", "parar.", "¿Parar?", "Pare de me mandar", "STOP!", "Baja", "  stop  "]) {
      expect(comecaComPalavraDeSaida(t), t).toBe(true);
    }
  });

  it("only the BEGINNING counts: a patient’s question and common conversation don’t go together", () => {
    for (const t of [
      "tem como parar a dor?",
      "quero saber se dá para parar o tratamento",
      "oi, tudo bem?",
      "não paro de pensar nisso",
      "",
      "   ",
      "123 !!!",
    ]) {
      expect(comecaComPalavraDeSaida(t), t).toBe(false);
    }
  });

  it("no corpus control phrases match — the same downside that protects the block", () => {
    const match = [...NOT_ASK_TO_SAIR, ...SPANISH_NOT_ASK, ...PT_PT_NOT_ASK].filter(
      (t) => comecaComPalavraDeSaida(t),
    );
    expect(match).toEqual([]);
    for (const t of [
      "Parar de tomar o remédio faz mal?",
      "Parar o tratamento agora é ruim?",
      "Pare de doer o dente, quando?",
    ]) {
      expect(comecaComPalavraDeSaida(t), t).toBe(false);
    }
  });

  it("missing text is fake without casting", () => {
    expect(comecaComPalavraDeSaida(null)).toBe(false);
    expect(comecaComPalavraDeSaida(undefined)).toBe(false);
  });
});

const SIGNATURE_WITH_OBJECT_BLOCKS = [
  "cancelar a assinatura das mensagens",
  "quero cancelar a assinatura dessas mensagens",
  "cancelar a assinatura da newsletter",
  "cancelar a assinatura das notificações",
  "quero cancelar a assinatura dos avisos",
  "cancelar minha assinatura das promoções",
  "quero cancelar a subscrição das mensagens",
  "cancelar la suscripción a los mensajes",
  "quiero cancelar mi suscripcion de sus promociones",
];

describe("with communication object, `assinatura` BLOCKS (#2971)", () => {
  for (const text of SIGNATURE_WITH_OBJECT_BLOCKS) {
    it(`bloqueia: ${text}`, () => {
      expect(ehPedidoDeOptOut(text)).toBe(true);
    });
  }

  it("the object that could be the PLANE does not block — it only scales", () => {
    for (const text of [
      "cancelar a assinatura do plano de mensagens",
      "cancelar a assinatura de mensagens",
      "cancelar a assinatura do whatsapp",
    ]) {
      expect(ehPedidoDeOptOut(text), text).toBe(false);
      expect(ehOptOutProvavel(text), text).toBe(true);
    }
  });
});

describe("the attendant's signature on the first line does not hide the order (#3078)", () => {
  it("(a) the case of the defect: `*Amanda Nobre:*` + `PARAR` is UNEQUIVOCAL order", () => {

    expect(ehPedidoDeOptOut("*Amanda Nobre:*\nPARAR")).toBe(true);

    expect(ehOptOutProvavel("*Amanda Nobre:*\nPARAR")).toBe(true);
  });

  it("(b) variations of the BOLD signature — all recognized", () => {
    for (const text of [
      "*Nome:*\nsair",
      "*Amanda Nobre*:\nPARAR",
      "*Amanda Nobre:*\nnao quero mais receber",
      "*Dra. Amanda Nobre:*\nparar de me mandar mensagem",
    ]) {
      expect(ehPedidoDeOptOut(text), `deveria reconhecer ${JSON.stringify(text)}`).toBe(true);
    }
  });

  it("(b) the signature mark is BOLD: the label without asterisks is no longer a signature (#3158)", () => {
    for (const text of ["Amanda Nobre:\nPARAR", "*Amanda Nobre*\nPARAR"]) {
      expect(semAssinaturaDaAtendente(text), `não deve recortar ${JSON.stringify(text)}`).toBe(text);
      expect(ehPedidoDeOptOut(text), text).toBe(false);
      expect(ehOptOutProvavel(text), text).toBe(false);
    }
  });

  it("(b) negative control: signature on a message that does NOT request output is still not requested", () => {


    for (const text of [
      "*Amanda Nobre:*\nBom dia, tudo bem?",
      "Amanda Nobre:\nvocês abrem amanhã?",
      "*Joana:*\nvou pensar e te falo",
    ]) {
      expect(ehPedidoDeOptOut(text), text).toBe(false);
      expect(ehOptOutProvavel(text), text).toBe(false);
    }
  });

  it("(e) short label without asterisks is NOT signature — the 5 false positives from #3158", () => {
    for (const text of [
      "Consulta de amanhã:\ncancelar",
      "Pedido 123:\ncancelar",
      "Remédio:\nparar?",
      "Dúvida:\nparar?",
      "Sua mensagem:\nPARAR",
    ]) {
      expect(ehPedidoDeOptOut(text), `não pode bloquear: ${JSON.stringify(text)}`).toBe(false);
      expect(ehOptOutProvavel(text), `não pode escalar: ${JSON.stringify(text)}`).toBe(false);
    }
  });

  it("(f) first line that IS the request blocks again — the 3 false negatives from #3158", () => {
    for (const text of [
      "*Não quero mais receber*\nobrigado",
      "*Pare de me mandar mensagem*\nchato",
      "Não quero mais receber:\nobrigado",
    ]) {
      expect(ehPedidoDeOptOut(text), `deve bloquear: ${JSON.stringify(text)}`).toBe(true);
      expect(ehOptOutProvavel(text), text).toBe(true);
    }
  });

  it("(f) the request is judged in BOTH texts: even with the innocent clipping, the original blocks (#3158)", () => {


    const text = "*Não quero mais receber:*\nobrigado";
    expect(semAssinaturaDaAtendente(text)).toBe("obrigado");
    expect(ehPedidoDeOptOut(text)).toBe(true);
  });

  it("(g) the 3 maintainer controls continue without blocking (#3158)", () => {
    for (const text of [
      "*Amanda Nobre:*\ntem como parar a dor?",
      "Ana:\nparar o tratamento?",
      "> PARAR\nnão, quero continuar",
    ]) {
      expect(ehPedidoDeOptOut(text), `não pode bloquear: ${JSON.stringify(text)}`).toBe(false);
      expect(ehOptOutProvavel(text), `não pode escalar: ${JSON.stringify(text)}`).toBe(false);
    }
  });

  it("(h) DECLARED LIMIT: `*Remédio:*` + `parar?` continues blocking (bold label = name)", () => {
    expect(ehPedidoDeOptOut("*Remédio:*\nparar?")).toBe(true);


    expect(ehPedidoDeOptOut("Remédio:\nparar?")).toBe(false);
  });

  it("(c) order WITHOUT signature remains recognized the same as today", () => {
    for (const text of ["PARAR", "sair", "nao quero mais receber", "parar de me mandar mensagem"]) {
      expect(ehPedidoDeOptOut(text), text).toBe(true);
    }
  });

  it("(d) legitimate two-line message does not become a request", () => {
    for (const text of [
      "Bom dia\nvamos falar amanha",
      "oi\nqueria saber o preço",
      "Bom dia:\nvamos falar amanha",
    ]) {
      expect(ehPedidoDeOptOut(text), text).toBe(false);
    }
  });

  it("ONE-LINE message is PRESERVED — `*PARAR:*` alone continues to block", () => {
    expect(semAssinaturaDaAtendente("*PARAR:*")).toBe("*PARAR:*");
    expect(ehPedidoDeOptOut("*PARAR:*")).toBe(true);
    expect(ehPedidoDeOptOut("PARAR:\n")).toBe(true);
  });

  it("the cut is pure and returns the REST intact (it doesn't decide anything)", () => {
    expect(semAssinaturaDaAtendente("*Amanda Nobre:*\nPARAR")).toBe("PARAR");
    expect(semAssinaturaDaAtendente("*Amanda Nobre*:\nPARAR")).toBe("PARAR");
    expect(semAssinaturaDaAtendente("*Amanda Nobre:*\nPARAR\npor favor")).toBe("PARAR\npor favor");

    expect(semAssinaturaDaAtendente("Amanda Nobre:\nPARAR\npor favor")).toBe(
      "Amanda Nobre:\nPARAR\npor favor",
    );
    expect(semAssinaturaDaAtendente("*Amanda Nobre*\nPARAR")).toBe("*Amanda Nobre*\nPARAR");
    expect(semAssinaturaDaAtendente("Bom dia\nvamos falar amanha")).toBe("Bom dia\nvamos falar amanha");
    expect(semAssinaturaDaAtendente("Bom dia, tudo bem:\nsegue o pedido")).toBe(
      "Bom dia, tudo bem:\nsegue o pedido",
    );

    expect(semAssinaturaDaAtendente(": nota\nPARAR")).toBe(": nota\nPARAR");
  });
});
