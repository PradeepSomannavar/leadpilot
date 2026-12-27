import { describe, expect, it, vi } from 'vitest';

import { MIRROR_WARN_ONLY, mirrorLeadStageToCrm } from './move-lead-stage';

const cfg = { supabase: {} as never };
const db = {} as never;

describe('mirrorLeadStageToCrm', () => {
  it("moves the card when the pipeline declares a destination for the step", async () => {
    const sync = vi.fn().mockResolvedValue({
      moveu: true, motivo: 'movido', leadId: 'lead-1', stageName: 'Negociação',
    });

    const r = await mirrorLeadStageToCrm(
      db, cfg as never,
      { tenantId: 'org-1', leadId: 'contato-1', toStage: 'negotiating' },
      { sync },
    );

    expect(r).toEqual({ ok: true });

    expect(sync).toHaveBeenCalledWith(cfg.supabase, {
      organizationId: 'org-1', contactId: 'contato-1', passo: 'negotiating',
    });
  });

  it("respects the published version pipelines: no authorized pipeline means no card movement", async () => {
    const sync = vi.fn().mockResolvedValue({
      moveu: false, motivo: 'fora_do_escopo', detalhe: 'nenhum funil liberado para este assistente',
    });

    const r = await mirrorLeadStageToCrm(
      db, cfg as never,
      { tenantId: 'org-1', leadId: 'contato-1', toStage: 'qualified', pipelineIds: [] },
      { sync },
    );

    expect(sync).toHaveBeenCalledWith(cfg.supabase, {
      organizationId: 'org-1', contactId: 'contato-1', passo: 'qualified', escopoDeFunis: [],
    });
    expect(r).toMatchObject({ ok: false, reason: 'fora_do_escopo' });
  });

  it("passes only pipelines that the published agent may modify to the synchronizer", async () => {
    const sync = vi.fn().mockResolvedValue({ moveu: true, motivo: 'movido' });

    const r = await mirrorLeadStageToCrm(
      db, cfg as never,
      { tenantId: 'org-1', leadId: 'contato-1', toStage: 'qualified', pipelineIds: ['funil-comercial'] },
      { sync },
    );

    expect(r).toEqual({ ok: true });
    expect(sync).toHaveBeenCalledWith(cfg.supabase, {
      organizationId: 'org-1', contactId: 'contato-1', passo: 'qualified',
      escopoDeFunis: ['funil-comercial'],
    });
  });

  it("an already occupied stage is success, not failure", async () => {
    const sync = vi.fn().mockResolvedValue({ moveu: false, motivo: 'ja_esta_la' });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toEqual({ ok: true });
  });

  it.each(['sem_mapeamento', 'sem_negocio', 'ambiguo'])(
    "reason %s becomes not_configured (warn-only, no inbox item)",
    async (reason) => {
      const sync = vi.fn().mockResolvedValue({ moveu: false, motivo: reason });
      const r = await mirrorLeadStageToCrm(
        db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'qualified' }, { sync },
      );
      expect(r.ok).toBe(false);
      expect(r).toMatchObject({ reason: 'not_configured' });
    },
  );

  it("database downtime becomes crm_unavailable: unavailability must NOT become normal state", async () => {


    const sync = vi.fn().mockResolvedValue({
      moveu: false, motivo: 'indisponivel', detalhe: 'TypeError: fetch failed',
    });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'crm_unavailable' });
    expect(MIRROR_WARN_ONLY.has('crm_unavailable')).toBe(false); // abre inbox
  });

  it("a write failure becomes crm_error, never success", async () => {
    const sync = vi.fn().mockResolvedValue({
      moveu: false, motivo: 'falha_de_escrita', detalhe: 'deadlock detected',
    });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'crm_error' });
    expect(MIRROR_WARN_ONLY.has('crm_error')).toBe(false); // abre inbox
  });

  it("a human moved the card first: distinct label, warn-only (no inbox), not not_configured", async () => {
    const sync = vi.fn().mockResolvedValue({ moveu: false, motivo: 'conflito_humano' });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'human_conflict' });
    expect(MIRROR_WARN_ONLY.has('human_conflict')).toBe(true); // sem ruído de inbox
  });

  it("an unknown reason does not silently become warn-only", async () => {
    const sync = vi.fn().mockResolvedValue({ moveu: false, motivo: 'inventado' });
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'crm_error' });
  });

  it("a synchronization error becomes crm_error and NEVER throws", async () => {
    const sync = vi.fn().mockRejectedValue(new Error('supabase fora'));
    const r = await mirrorLeadStageToCrm(
      db, cfg as never, { tenantId: 'o', leadId: 'c', toStage: 'won' }, { sync },
    );
    expect(r).toMatchObject({ ok: false, reason: 'crm_error' });
  });
});
