import { describe, expect, it } from "vitest";

import { extractMetaAttribution } from "@/lib/channels/atribuicao-de-anuncio-oficial";
import { extrairAtribuicaoWaha } from "@/lib/waha/atribuicao-de-anuncio";
import { montaPayloadDoClone } from "@/lib/leads/clonar-para-funil";
import { buildContext } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  ancoraCtwaDaMensagem,
  ocultarProvaMetaNaResposta,
  removerProvaMetaLeadSubmitted,
} from "@/lib/leads/prova-meta-lead-submitted";

const click = "ctwa-atual";
const proof = { platform: "meta_ads", source_type: "ad", ctwa_clid: click };

describe("Feature The gateway to the official main", () => {
  it("anchors only the explicit ctwa_clid of the current inbound referral", () => {
    expect(
      ancoraCtwaDaMensagem(
        extractMetaAttribution({
          source_type: "ad",
          source_id: "anuncio-1",
          ctwa_clid: click,
        }),
      ),
    ).toEqual({ meta_ctwa_message_v1: proof });
    expect(
      ancoraCtwaDaMensagem(
        extractMetaAttribution({
          source_type: "ad",
          source_id: "anuncio-1",
        }),
      ),
    ).toEqual({});
    expect(
      ancoraCtwaDaMensagem(
        extractMetaAttribution({
          source_type: "post",
          ctwa_clid: click,
        }),
      ),
    ).toEqual({});
  });

  it("WAHA separa ctwaClid de sourceId", () => {
    const message = (ad: Record<string, unknown>) => ({
      extendedTextMessage: { contextInfo: { externalAdReply: ad } },
    });
    expect(
      ancoraCtwaDaMensagem(
        extrairAtribuicaoWaha(
          message({
            sourceType: "ad",
            sourceId: "anuncio-1",
            ctwaClid: click,
          }),
        ),
      ),
    ).toEqual({ meta_ctwa_message_v1: proof });
    expect(
      ancoraCtwaDaMensagem(
        extrairAtribuicaoWaha(
          message({
            sourceType: "ad",
            sourceId: "anuncio-1",
          }),
        ),
      ),
    ).toEqual({});
  });

  it("the clone used by the router and automation maintains common origin and removes proof", () => {
    const payload = montaPayloadDoClone(
      {
        id: "11111111-1111-4111-8111-111111111111",
        pipeline_id: "22222222-2222-4222-8222-222222222222",
        status: "open",
        title: "Negócio de origem",
        source_metadata: { campanha: "ads", meta_capi_lead_birth_v1: proof },
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        pipeline_id: "44444444-4444-4444-8444-444444444444",
        position: 0,
        is_won: false,
        is_lost: false,
        is_archived: false,
      },
    );
    expect(payload.source_metadata).toEqual({
      campanha: "ads",
      clonado_de: {
        lead_id: "11111111-1111-4111-8111-111111111111",
        pipeline_id: "22222222-2222-4222-8222-222222222222",
      },
    });
  });

  it("generic inputs only lose the reserved key", () => {
    expect(
      removerProvaMetaLeadSubmitted({ campanha: "ads", meta_capi_lead_birth_v1: proof }),
    ).toEqual({ campanha: "ads" });
  });

  it("business answers omit the proof without changing the inner line", () => {
    const lead = {
      id: "11111111-1111-4111-8111-111111111111",
      source_metadata: { campanha: "ads", meta_capi_lead_birth_v1: proof },
    };
    expect(ocultarProvaMetaNaResposta(lead).source_metadata).toEqual({ campanha: "ads" });
    expect(lead.source_metadata).toHaveProperty("meta_capi_lead_birth_v1");
  });

  it("the context of automations does not provide the proof reserved for actions", async () => {
    const lead = {
      id: "11111111-1111-4111-8111-111111111111",
      contact_id: null,
      source_metadata: { campanha: "ads", meta_capi_lead_birth_v1: proof },
    };
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      maybeSingle: async () => ({ data: lead }),
    };
    const admin = { from: () => query };
    const event = {
      organization_id: "22222222-2222-4222-8222-222222222222",
      entity_kind: "crm_lead",
      entity_id: lead.id,
      event_type: "lead.created",
      payload: {},
    } as EventRow;

    const context = await buildContext(admin as never, event);
    expect(context.lead).toMatchObject({ source_metadata: { campanha: "ads" } });
    expect(filters).toContainEqual(["organization_id", event.organization_id]);
    expect(lead.source_metadata).toHaveProperty("meta_capi_lead_birth_v1");
  });
});
