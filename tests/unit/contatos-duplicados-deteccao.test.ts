import { describe, expect, it } from "vitest";

import {
  chaveDeTelefone,
  encontrarContatosDuplicados,
  ligadosPorMotivoForte,
  principalSugerido,
  type ContatoParaDeduplicar,
} from "@/lib/contacts/duplicados";

function contato(
  id: string,
  campos: Partial<ContatoParaDeduplicar> = {},
): ContatoParaDeduplicar {
  return {
    id,
    name: null,
    display_name: null,
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    wa_identity: null,
    wa_lid: null,
    is_merged_into: null,
    is_anonymized: false,
    source_metadata: null,
    created_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    ...campos,
  };
}

describe("encontrarContatosDuplicados", () => {
  it("agrupa o MESMO celular escrito com e sem o nono dígito", () => {
    // 12 dígitos (como o `wa_id` às vezes chega) e 13 (como o brasileiro
    // digita). Strings distintas para o índice único, mesma pessoa no mundo.
    const grupos = encontrarContatosDuplicados([
      contato("a", { phone_number: "+553198966398" }),
      contato("b", { phone_number: "+5531998966398" }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(grupos[0]!.motivos).toContain("telefone");
  });

  it("agrupa o telefone que a ingestão do WhatsApp parkou em conflito", () => {
    const grupos = encontrarContatosDuplicados([
      contato("dono-do-numero", { phone_number: "+5531998966398" }),
      contato("lid", {
        phone_number: null,
        source_metadata: { telefone_em_conflito: "+5531998966398" },
      }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.motivos).toContain("telefone_em_conflito");
  });

  it("une A-B-C num grupo só quando os critérios se encadeiam", () => {
    // A~B pelo telefone, B~C pelo e-mail. Oferecer duas fusões separadas
    // produziria a segunda já inválida — a primeira teria mesclado B.
    const grupos = encontrarContatosDuplicados([
      contato("a", { phone_number: "+5531998966398" }),
      contato("b", { phone_number: "+5531998966398", email: "j@ex.com" }),
      contato("c", { email: "J@Ex.com" }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(grupos[0]!.motivos).toEqual(["email", "telefone"]);
  });

  it("não oferece contato anonimizado nem contato já mesclado", () => {
    // L-04 é irreversível: reencaixar a linha anonimizada num contato ativo a
    // traria de volta ao atendimento pela porta dos fundos.
    const grupos = encontrarContatosDuplicados([
      contato("vivo", { phone_number: "+5531998966398" }),
      contato("anon", { phone_number: "+5531998966398", is_anonymized: true }),
      contato("lapide", { phone_number: "+5531998966398", is_merged_into: "vivo" }),
    ]);
    expect(grupos).toHaveLength(0);
  });

  it("não inventa grupo a partir de campo vazio", () => {
    const grupos = encontrarContatosDuplicados([
      contato("a"),
      contato("b"),
      contato("c", { email: "" }),
    ]);
    expect(grupos).toEqual([]);
  });
});

describe("encontrarContatosDuplicados: CPF", () => {
  const HASH = "3f7a1c0d9b2e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e";

  it("CPF igual e não vazio une o par com o motivo `cpf` — mesmo com nomes diferentes", () => {
    const grupos = encontrarContatosDuplicados([
      contato("a", { name: "Maria Souza Lima", cpf_hash: HASH, phone_number: "+553198881111" }),
      contato("b", { name: "M. S. Lima", cpf_hash: HASH, phone_number: "+553198882222" }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(grupos[0]!.motivos).toEqual(["cpf"]);
  });

  it("CPF vazio ou nulo em AMBOS não une — vazio não é documento", () => {
    const nulos = encontrarContatosDuplicados([contato("a"), contato("b")]);
    const vazios = encontrarContatosDuplicados([
      contato("a", { cpf_hash: "" }),
      contato("b", { cpf_hash: "" }),
    ]);
    expect(nulos).toEqual([]);
    expect(vazios).toEqual([]);
  });

  it("CPF igual encadeia com o telefone: A-B por CPF e B-C por telefone = UM grupo", () => {
    const grupos = encontrarContatosDuplicados([
      contato("a", { cpf_hash: HASH }),
      contato("b", { cpf_hash: HASH, phone_number: "+553198966398" }),
      contato("c", { phone_number: "+553198966398" }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(grupos[0]!.motivos).toEqual(["cpf", "telefone"]);
  });

  it("CPF diferente NÃO une, e o par de nome não entra pela porta do CPF", () => {
    const grupos = encontrarContatosDuplicados([
      contato("a", { name: "Ana Paula Silva", cpf_hash: HASH }),
      contato("b", { name: "Ana Paula Silva", cpf_hash: `${HASH.slice(0, -1)}f` }),
    ]);
    expect(grupos).toEqual([]);
  });

  it("ficha anonimizada ou já mesclada fica de fora mesmo com o CPF igual", () => {
    const grupos = encontrarContatosDuplicados([
      contato("vivo", { cpf_hash: HASH }),
      contato("anon", { cpf_hash: HASH, is_anonymized: true }),
      contato("lapide", { cpf_hash: HASH, is_merged_into: "vivo" }),
    ]);
    expect(grupos).toEqual([]);
  });
});

describe("encontrarContatosDuplicados: WhatsApp", () => {
  const LID = "100000000000001";

  it("a mesma `wa_identity` de lid une o par com o motivo `whatsapp` — mesmo com nomes diferentes", () => {
    // Sabotagem: tirar o mapa por `wa_identity` deixa este caso vermelho — as duas
    // fichas nascem do MESMO @lid e seguem separadas na tela.
    const grupos = encontrarContatosDuplicados([
      contato("a", { name: "Maria Souza", wa_identity: `lid:${LID}`, wa_lid: LID }),
      contato("b", { name: "M. Souza", wa_identity: `lid:${LID}`, wa_lid: LID }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(grupos[0]!.motivos).toEqual(["whatsapp"]);
  });

  it("a `wa_lid` reencontra o par quando a identidade mudou de lid para telefone", () => {
    // O caso que a 0122 descreve: a ficha nasceu `lid:X`; quando o telefone é
    // descoberto, `wa_identity` vira `phone:+Y` e SÓ `wa_lid` ainda liga as duas.
    const grupos = encontrarContatosDuplicados([
      contato("com-telefone", {
        phone_number: "+553****1111",
        wa_identity: "phone:+553****1111",
        wa_lid: LID,
      }),
      contato("so-lid", { wa_identity: `lid:${LID}`, wa_lid: LID }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.motivos).toEqual(["whatsapp"]);
  });

  it("`wa_identity`/`wa_lid` vazios em AMBOS não unem — vazio não é conta de WhatsApp", () => {
    // O erro simétrico ao do CPF: `"" === ""` agruparia toda ficha sem WhatsApp
    // num cadastro só.
    const grupos = encontrarContatosDuplicados([
      contato("a"),
      contato("b", { wa_identity: "", wa_lid: "" }),
      contato("c", { wa_identity: "  ", wa_lid: "  " }),
    ]);
    expect(grupos).toEqual([]);
  });

  it("WhatsApp encadeia com o CPF: A-B pela conta e B-C pelo documento = UM grupo", () => {
    const HASH = "aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233";
    const grupos = encontrarContatosDuplicados([
      contato("a", { wa_identity: `lid:${LID}`, wa_lid: LID }),
      contato("b", { wa_identity: `lid:${LID}`, wa_lid: LID, cpf_hash: HASH }),
      contato("c", { cpf_hash: HASH }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(grupos[0]!.motivos).toEqual(["cpf", "whatsapp"]);
  });

  it("o motivo `whatsapp` NÃO aparece quando só o telefone casa", () => {
    const grupos = encontrarContatosDuplicados([
      contato("a", { phone_number: "+553****6398", wa_identity: "phone:+553****6398" }),
      contato("b", { phone_number: "+553****6398", wa_identity: "phone:+553****6398" }),
    ]);
    expect(grupos[0]!.motivos).toEqual(["telefone"]);
  });
});

describe("ligadosPorMotivoForte", () => {
  const HASH = "aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233";

  it("o mesmo CPF liga o par — é o que faz `dispensar-par` recusar a dispensa", () => {
    const a = contato("a", { cpf_hash: HASH, phone_number: "+553198881111" });
    const b = contato("b", { cpf_hash: HASH, phone_number: "+553198882222" });
    expect(ligadosPorMotivoForte(a, b)).toBe(true);
  });

  it("CPF vazio ou ausente não liga nada", () => {
    const vazioA = contato("a", { cpf_hash: "" });
    const vazioB = contato("b", { cpf_hash: "" });
    expect(ligadosPorMotivoForte(vazioA, vazioB)).toBe(false);
    expect(ligadosPorMotivoForte(contato("a"), contato("b"))).toBe(false);
  });

  it("CPF diferente com telefone diferente não liga", () => {
    expect(ligadosPorMotivoForte(contato("a", { cpf_hash: HASH }), contato("b", { cpf_hash: `${HASH}b` }))).toBe(
      false,
    );
  });
});

describe("principalSugerido", () => {
  it("sugere quem tem atividade mais recente, e no empate o mais antigo", () => {
    const grupo = encontrarContatosDuplicados([
      contato("velho", {
        phone_number: "+5531998966398",
        created_at: "2025-01-01T00:00:00.000Z",
        last_activity_at: "2026-01-01T00:00:00.000Z",
      }),
      contato("ativo", {
        phone_number: "+5531998966398",
        created_at: "2026-06-01T00:00:00.000Z",
        last_activity_at: "2026-08-01T00:00:00.000Z",
      }),
    ])[0]!;
    expect(principalSugerido(grupo)).toBe("ativo");
  });

  it("sem atividade em nenhum dos dois, sugere o mais antigo — nunca sorteia", () => {
    const grupo = encontrarContatosDuplicados([
      contato("novo", { phone_number: "+5531998966398", created_at: "2026-06-01T00:00:00.000Z" }),
      contato("antigo", { phone_number: "+5531998966398", created_at: "2025-01-01T00:00:00.000Z" }),
    ])[0]!;
    expect(principalSugerido(grupo)).toBe("antigo");
  });
});

describe("chaveDeTelefone", () => {
  it("devolve vazio para ausência, e só dígitos para um número", () => {
    expect(chaveDeTelefone(null)).toBe("");
    expect(chaveDeTelefone("   ")).toBe("");
    expect(chaveDeTelefone("+55 (31) 99896-6398")).toMatch(/^\d+$/);
  });
});

describe("o tipo de atividade que o SQL escreve é o que a timeline conhece", () => {
  const arquivos = [
    "supabase/migrations/20260904190000_0215_juntar_contatos_duplicados.sql",
    "supabase/baseline.sql",
  ];

  it("a migration E o apêndice do baseline gravam exatamente 'contacts_merged'", async () => {
    const { readFile } = await import("node:fs/promises");
    for (const caminho of arquivos) {
      const sql = await readFile(caminho, "utf-8");
      // Controle positivo do instrumento: o arquivo certo foi lido.
      expect(sql, caminho).toContain("fn_mesclar_contatos");
      expect(sql, caminho).toContain("'contacts_merged'");
    }
  });

  it("a timeline tem rótulo próprio para 'contacts_merged' — nada de fallback", async () => {
    const { ACTIVITY_LABELS, ACTIVITY_LABEL_FALLBACK } = await import(
      "@/lib/leads/activity-vocabulary"
    );
    expect(Object.keys(ACTIVITY_LABELS)).toContain("contacts_merged");
    expect(ACTIVITY_LABELS.contacts_merged).not.toBe(ACTIVITY_LABEL_FALLBACK);
  });
});
