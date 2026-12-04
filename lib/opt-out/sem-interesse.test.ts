import { describe, expect, it } from "vitest";

import { ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import { classificarSemInteresse, ehFraseDeSemInteresse } from "@/lib/opt-out/sem-interesse";

describe("ehFraseDeSemInteresse", () => {
  it.each([
    "Não tenho interesse",
    "nao tenho interesse, obrigado",
    "Não temos interesse no momento.",
    "Não tenho mais interesse",
    "não tenho nenhum interesse nisso",
    "Aqui não tem interesse",
    "A empresa não tem interesse",
    "Não me interessa",
    "não nos interessa, valeu",
    "Não estou interessado",
    "não tô interessada",
    "Não estamos interessados",
    "Estou sem interesse",
    "Sem interesse, obrigado",
    "Não tenho interesse, mas obrigado pelo contato",
    "não tenho interesse. quem te passou meu número?",
    "Bom dia. Não temos interesse.",
    "Não tenho interesse no serviço de vocês",
    "não tenho interesse em contratar, obrigado",
    "Por enquanto não tenho interesse",
    "Não tenho interesse agora, valeu",
    "não quero, não tenho interesse",
    "Não tenho interesse, de onde vocês tiraram meu número?",
    "Não estou interessado, já tenho site",

    "No tengo interés",
    "no me interesa, gracias",
    "No estamos interesados",
  ])("recusa: %s", (sentence) => {
    expect(ehFraseDeSemInteresse(sentence)).toBe(true);
  });

  it.each([
    "Tenho interesse, quanto custa?",
    "Não quero pagar caro",
    "Não quero perder a vaga",
    "e se eu não tiver interesse?",
    "Caso não tenha interesse eu aviso",
    "Se não tenho interesse, por que responderia?",
    "Não é que não tenho interesse, só estou sem tempo",
    "Não tenho interesse nesse plano, mas tem outro mais barato?",
    "Vocês não têm interesse em uma parceria?",
    "Não tem interesse em conhecer nosso produto?",
    "parcelamento sem juros?",
    "",

    "No me interesa ese plan, pero sí el otro",
  ])("NÃO é recusa: %s", (sentence) => {
    expect(ehFraseDeSemInteresse(sentence)).toBe(false);
  });



  it.each([
    "Não tenho interesse no plano mensal, quero o anual",
    "não tenho interesse em parcelar, vou pagar à vista",
    "Não estou interessado em pagar caro, qual o valor?",
    "Não me interessa o preço, quero qualidade",
    "Quem disse que não tenho interesse?",
    "Não tenho interesse? Claro que tenho! Me manda o preço",
    "Eu não disse que não tenho interesse",
    "Não tenho interesse em fidelidade, quero avulso. Quanto fica?",

    "Não tenho interesse no plano mensal",
    "Se for caro, não tenho interesse",
    "Você acha que não tenho interesse?",
    "Quero o anual. Não tenho interesse no mensal",
    "Não tenho interesse. Vocês fazem entrega?",


    "Não tenho interesse nisso, quero o outro modelo",
    "Não tenho interesse agora, me manda o preço para o mês que vem",
    "Por enquanto não tenho interesse, quanto fica no ano que vem",
    "Não tenho interesse nesse serviço, quero o site completo",
  ])("cliente escolhendo, NÃO é recusa: %s", (sentence) => {
    expect(ehFraseDeSemInteresse(sentence)).toBe(false);
    expect(ehPedidoDeOptOut(sentence)).toBe(false);
  });

  it("nulo and vazio nãthe casam", () => {
    expect(ehFraseDeSemInteresse(null)).toBe(false);
    expect(ehFraseDeSemInteresse(undefined)).toBe(false);
    expect(ehFraseDeSemInteresse("   ")).toBe(false);
  });

  it("nãthe alarga the PARAR: 'nãthe tenho interesse' continues without bloquear", () => {
    // A cerca da outra regra: esta frase grava recusa de ofertas, nunca is_blocked.
    expect(ehPedidoDeOptOut("Não tenho interesse")).toBe(false);
    expect(ehPedidoDeOptOut("Não me interessa")).toBe(false);
  });
});

describe("classificarSemInteresse", () => {
  it.each([
    "Não tenho interesse agora, me chama mês que vem",
    "não estou interessado agora, talvez mais pra frente",
    "Não temos interesse no momento.",
    "Por enquanto não tenho interesse",
    "Não tenho interesse agora, valeu",
    "agora não tenho interesse, quem sabe depois",
    "não me interessa por enquanto, obrigado",
    "Agora não, me chama mês que vem",
    "no momento não, me procura mais pra frente",

    "Por enquanto não tenho interesse, talvez depois das férias",
    "Não tenho interesse no momento, me chama no mês que vem que eu vejo a agenda",

    "No momento não estamos interessados, me procura no ano que vem",
    "não tenho interesse agora, só quando eu vender o apartamento, mais pra frente",

    "No tengo interés por ahora",
  ])("adiamento: %s", (sentence) => {
    expect(classificarSemInteresse(sentence)).toBe("adiamento");
  });

  it.each([
    "Não tenho interesse",
    "nao tenho interesse, obrigado",
    "Não tenho mais interesse",
    "Não estou interessado, já tenho site",
    "não tenho interesse, nem agora nem nunca",
    "Não tenho interesse, não me chama nunca mais",

    "não tenho interesse, já tenho dentista",
    "Não temos interesse, já fechamos com outra imobiliária",
  ])("recusa: %s", (sentence) => {
    expect(classificarSemInteresse(sentence)).toBe("recusa");
  });

  it.each([
    "não tenho interesse, agora me tira da lista",
    "Não tenho interesse agora nem depois, me tira da lista",

    "Não tenho interesse por enquanto, me tira da lista",
  ])("pedido de saída nunca é adiamento — é o PARAR: %s", (sentence) => {
    expect(ehPedidoDeOptOut(sentence)).toBe(true);
    expect(classificarSemInteresse(sentence)).not.toBe("adiamento");
  });

  it.each([
    "agora não",
    "Agora não posso falar",
    "Oi! Qual o horário de vocês?",
    "Não tenho interesse nesse horário, tem às 15h?",
    "não tenho interesse em fazer o clareamento agora, só a limpeza",
    "Não tenho interesse nesse apartamento, tem outro de dois quartos?",
    "Não tenho interesse agora, me manda o preço para o mês que vem",
  ])("nem recusa nem adiamento: %s", (sentence) => {
    expect(classificarSemInteresse(sentence)).toBeNull();
  });
});
