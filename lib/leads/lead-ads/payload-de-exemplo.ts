

export interface RespostasDoExemplo {
  nome: string;
  telefone: string;
  email: string;

  extras: Array<{ name: string; values: string[] }>;
}

const RESPONSES_OF_EXAMPLE: RespostasDoExemplo = {
  nome: "Maria Aparecida Souza",
  telefone: "(11) 98888-7777",
  email: "maria.souza@exemplo.com.br",
  extras: [
    { name: "qual_o_seu_objetivo", values: ["Comprar nos próximos 30 dias"] },
    { name: "cidade", values: ["São Paulo"] },
  ],
};


export const PAYLOAD_DOCUMENTADO_DA_META = `{
  "object": "page",
  "entry": [
    {
      "id": "102938475657483",
      "time": 1793448000,
      "changes": [
        {
          "field": "leadgen",
          "value": {
            "ad_id": "52566549792345",
            "adgroup_id": "52566549792346",
            "campaign_id": "52566549792347",
            "created_time": 1793447940,
            "form_id": "1187654321098765",
            "leadgen_id": "9988776655443322",
            "page_id": "102938475657483",
            "field_data": [
              { "name": "full_name", "values": ["Maria Aparecida Souza"] },
              { "name": "phone_number", "values": ["(11) 98888-7777"] },
              { "name": "email", "values": ["maria.souza@exemplo.com.br"] },
              { "name": "qual_o_seu_objetivo", "values": ["Comprar nos próximos 30 dias"] },
              { "name": "cidade", "values": ["São Paulo"] }
            ]
          }
        }
      ]
    }
  ]
}`;

export interface OpcoesDaEntrega {
  leadgenId?: string;

  entradaEm?: number;

  comRespostas?: boolean;
  nome?: string;
  telefone?: string;
  email?: string;
  comLeadgenId?: boolean;
  extras?: Array<{ name: string; values: string[] }>;
}


export function entregaDoLeadAds(options: OpcoesDaEntrega = {}): string {
  const responses = options.comRespostas === false ? [] : responsesDefault(options);
  const value: Record<string, unknown> = {
    ad_id: "52566549792345",
    adgroup_id: "52566549792346",
    campaign_id: "52566549792347",
    created_time: (options.entradaEm ?? 1793448000) - 60,
    form_id: "1187654321098765",
    page_id: "102938475657483",
    ...(options.comLeadgenId === false
      ? {}
      : { leadgen_id: options.leadgenId ?? "9988776655443322" }),
    ...(options.comRespostas === false ? {} : { field_data: responses }),
  };
  return JSON.stringify({
    object: "page",
    entry: [
      {
        id: "102938475657483",
        time: options.entradaEm ?? 1793448000,
        changes: [{ field: "leadgen", value: value }],
      },
    ],
  });
}

function responsesDefault(options: OpcoesDaEntrega): Array<{ name: string; values: string[] }> {
  return [
    { name: "full_name", values: [options.nome ?? RESPONSES_OF_EXAMPLE.nome] },
    { name: "phone_number", values: [options.telefone ?? RESPONSES_OF_EXAMPLE.telefone] },
    { name: "email", values: [options.email ?? RESPONSES_OF_EXAMPLE.email] },
    ...(options.extras ?? RESPONSES_OF_EXAMPLE.extras),
  ];
}


export const ESPERADO_DO_EXEMPLO = {
  leadgenId: "9988776655443322",
  formId: "1187654321098765",
  pageId: "102938475657483",
  adId: "52566549792345",
  campaignId: "52566549792347",
  nome: RESPONSES_OF_EXAMPLE.nome,

  telefone: "+5511988887777",
  email: RESPONSES_OF_EXAMPLE.email,
} as const;
