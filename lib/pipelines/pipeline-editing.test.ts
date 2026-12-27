import { describe, expect, it } from 'vitest';
import {
  INITIAL_STAGES,
  nameTakenByActivePipeline,
  canDeletePermanently,
  rulesPointingTo,
  exclusiveFlagUpdates,
  defaultUpdates,
  validateArchiving,
  validatePipelineName,
  type PipelineDependencies,
  type EditablePipeline,
} from './pipeline-editing';

const pipelines: EditablePipeline[] = [
  { id: 'f1', name: 'Orders', slug: 'pedidos', position: 1000, is_default: true, is_archived: false },
  { id: 'f2', name: 'Clínica', slug: 'clinica', position: 2000, is_default: false, is_archived: false },
  { id: 'f3', name: 'Pós venda', slug: 'pos_venda', position: 3000, is_default: false, is_archived: false },
];

const withoutDependency: PipelineDependencies = { negocios: 0, fontesDeWebhook: [], regrasAtivas: [] };

describe('validarNomeDeFunil', () => {
  it('rejection name vazio and name só of espaçthe', () => {
    expect(validatePipelineName('', pipelines, null).ok).toBe(false);
    expect(validatePipelineName('   ', pipelines, null).ok).toBe(false);
  });

  it('rejection name repetido, citando the funil that já existe', () => {
    const r = validatePipelineName('Clínica', pipelines, null);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Clínica/);
  });

  it('aceita the próprio name to the renomear', () => {
    expect(validatePipelineName('Clínica', pipelines, 'f2').ok).toBe(true);
  });

  it('dobra acento and espaçthe internal — "Pos  venda" é the same funil that "Pós venda"', () => {
    expect(validatePipelineName('Pos  venda', pipelines, null).ok).toBe(false);
  });

  it('funil arquivado nãthe bloqueia the name — ele saiu of the lista', () => {

    const withArchived = [
      ...pipelines,
      { id: 'f9', name: 'Antigo', slug: 'antigo', position: 4000, is_default: false, is_archived: true },
    ];
    expect(validatePipelineName('Antigo', withArchived, null).ok).toBe(true);
  });
});

describe('validarArquivamento', () => {
  it('rejection arquivar the único funil ativo — the Kanban ficaria without quadro', () => {
    const onlyOne = [pipelines[0]!];
    const r = validateArchiving(onlyOne, 'f1', withoutDependency);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Orders/);
  });

  it('rejection arquivar the funil padrãthe, mandando eleger outro before', () => {


    const r = validateArchiving(pipelines, 'f1', withoutDependency);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Default/i);
  });

  it('rejection when é destino of fonte of webhook, NOMEANDO the fonte', () => {


    const r = validateArchiving(pipelines, 'f2', { ...withoutDependency, fontesDeWebhook: ['Landing page'] });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Landing page/);
  });

  it('rejection when the regra of automaçãthe ativa aponta for ele, NOMEANDO the regra', () => {


    const r = validateArchiving(pipelines, 'f2', { ...withoutDependency, regrasAtivas: ['Lead do site'] });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Lead do site/);
  });

  it('permite arquivar funil with negócios — the histórico continues of pé', () => {
    expect(validateArchiving(pipelines, 'f2', { ...withoutDependency, negocios: 42 }).ok).toBe(true);
  });

  it('rejection funil that nãthe é of the lista, mandando recarregar', () => {
    expect(validateArchiving(pipelines, 'inexistente', withoutDependency).ok).toBe(false);
  });

  it('when é the único and é the padrãthe, explica the unicidade — é what the usuário pode resolver', () => {

    const onlyOne = [pipelines[0]!];
    const r = validateArchiving(onlyOne, 'f1', withoutDependency);
    expect(r.ok === false && r.erro).toMatch(/«Orders» is the only active pipeline\./i);
  });

  it('rejection arquivar the funil of clientes when none outro está marcado (#2559)', () => {
    const withBrand = pipelines.map((f) => (f.id === 'f2' ? { ...f, is_client_pipeline: true } : f));
    const r = validateArchiving(withBrand, 'f2', withoutDependency);
    expect(r.ok).toBe(false);
    const error = r.ok === false ? r.erro : '';
    expect(error).toMatch(/client pipeline/);
    expect(error).toMatch(/Mark ANOTHER pipeline as the client pipeline before archiving this one\./);

    expect(error).toContain('{nome}');
  });

  it('with OUTRO já marcado, the arquivamento continues liberado (#2559)', () => {
    const withTwo = pipelines.map((f) => ({ ...f, is_client_pipeline: f.id === 'f2' || f.id === 'f3' }));
    expect(validateArchiving(withTwo, 'f2', withoutDependency).ok).toBe(true);
  });
});

describe('nomeOcupadoPorAtivo', () => {


  it('returns the name of the ATIVO that já ocupa the name of the arquivado, dobrando acento and espaçthe', () => {
    const list = [
      pipelines[0]!,
      { ...pipelines[1]!, name: 'pos  venda' },
      { ...pipelines[2]!, name: 'Antigo' },
      { id: 'f9', name: ' antigo ', slug: 'antigo', position: 4000, is_default: false, is_archived: true },
    ];
    expect(nameTakenByActivePipeline(list, 'f9')).toBe('Antigo');
    expect(nameTakenByActivePipeline([...pipelines.slice(0, 2), { ...pipelines[2]!, is_archived: true }], 'f3')).toBeNull();
  });

  it('the próprio funil arquivado nãthe colide consigo same, and without funil nãthe há name', () => {
    const archived = { ...pipelines[2]!, is_archived: true };
    expect(nameTakenByActivePipeline([...pipelines.slice(0, 2), archived], 'f3')).toBeNull();
    expect(nameTakenByActivePipeline(pipelines, 'inexistente')).toBeNull();
  });
});

describe('podeExcluirDeVez', () => {
  it('rejection excluir funil with negócios, oferecendo arquivar', () => {
    const r = canDeletePermanently(pipelines, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Archive/i);
  });

  it('funil ATIVO with negócios → continues mandando arquivar, that é the porta certa of quem tem lista viva', () => {
    const r = canDeletePermanently(pipelines, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Archive instead of deleting — the pipeline leaves the list and nothing is lost\./);
  });

  it('funil JÁ arquivado with negócios → the rejection nãthe manda arquivar of novo', () => {
    const archivedLocal = pipelines.map((f) => (f.id === 'f2' ? { ...f, is_archived: true } : f));
    const r = canDeletePermanently(archivedLocal, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    const error = r.ok === false ? r.erro : '';
    expect(error).not.toMatch(/Arquive em vez de excluir/);
    expect(error).toMatch(/It's already archived, so archiving again doesn't solve it:/i);
    expect(error).toMatch(/unarchive it and resolve the deals before deleting\./i);
    expect(error).toMatch(/3 negócios/);
  });

  it('permite excluir the funil criado by engano — zero of tudo', () => {
    expect(canDeletePermanently(pipelines, 'f2', withoutDependency).ok).toBe(true);
  });

  it('herda every rejection of the arquivamento — excluir é more grave, NEVER more permissivo', () => {
    expect(canDeletePermanently(pipelines, 'f1', withoutDependency).ok).toBe(false);
    expect(canDeletePermanently(pipelines, 'f2', { ...withoutDependency, fontesDeWebhook: ['LP'] }).ok).toBe(false);
    expect(canDeletePermanently(pipelines, 'f2', { ...withoutDependency, regrasAtivas: ['R'] }).ok).toBe(false);
  });
});

describe('updatesDePadrao', () => {
  it('libera the padrãthe anterior before of marcar the novo', () => {


    const updates = defaultUpdates(pipelines, 'f2');
    expect(updates).toEqual([
      { pipelineId: 'f1', patch: { is_default: false } },
      { pipelineId: 'f2', patch: { is_default: true } },
    ]);
  });

  it('nãthe emite nada when the funil já é the padrãthe', () => {
    expect(defaultUpdates(pipelines, 'f1')).toEqual([]);
  });

  it('without padrãthe anterior, só marca the novo', () => {
    const withoutDefault = pipelines.map((f) => ({ ...f, is_default: false }));
    expect(defaultUpdates(withoutDefault, 'f2')).toEqual([{ pipelineId: 'f2', patch: { is_default: true } }]);
  });

  it('libera the padrãthe anterior same ARQUIVADO — the índice nãthe recorta arquivado', () => {
    const archivedWasDefault = [
      { id: 'fz', name: 'Velho', slug: 'velho', position: 500, is_default: true, is_archived: true },
      { ...pipelines[1]!, is_default: false },
    ];
    expect(defaultUpdates(archivedWasDefault, 'f2')).toEqual([
      { pipelineId: 'fz', patch: { is_default: false } },
      { pipelineId: 'f2', patch: { is_default: true } },
    ]);
  });

  it('nãthe emite nada for funil that nãthe está in the lista', () => {
    expect(defaultUpdates(pipelines, 'inexistente')).toEqual([]);
  });
});

describe('updatesDeMarcaExclusiva — funil of clientes', () => {
  const withCustomers: EditablePipeline[] = [
    { ...pipelines[0]!, is_client_pipeline: false },
    { ...pipelines[1]!, is_client_pipeline: true },
    { ...pipelines[2]!, is_client_pipeline: false },
  ];

  it('libera the anterior before of marcar the novo', () => {
    expect(exclusiveFlagUpdates(withCustomers, 'f3', 'is_client_pipeline')).toEqual([
      { pipelineId: 'f2', patch: { is_client_pipeline: false } },
      { pipelineId: 'f3', patch: { is_client_pipeline: true } },
    ]);
  });

  it('nãthe emite nada when the funil já é the of clientes', () => {
    expect(exclusiveFlagUpdates(withCustomers, 'f2', 'is_client_pipeline')).toEqual([]);
  });

  it('none anterior (the estado of every instalaçãthe nova) — só marca the novo', () => {
    expect(exclusiveFlagUpdates(pipelines, 'f2', 'is_client_pipeline')).toEqual([
      { pipelineId: 'f2', patch: { is_client_pipeline: true } },
    ]);
  });

  it('the same funil pode ser padrãthe and of clientes — nada prevents', () => {
    // A organização que tem UM funil só é o caso comum de instalação nova.

    expect(exclusiveFlagUpdates(pipelines, 'f1', 'is_client_pipeline')).toEqual([
      { pipelineId: 'f1', patch: { is_client_pipeline: true } },
    ]);
  });
});

describe('regrasQueApontamPara', () => {
  const rule = (name: string, is_active: boolean, pipelineId: string) => ({
    name,
    is_active,
    actions: [{ type: 'create_or_move_lead', config: { pipeline_id: pipelineId, stage_id: 's1' } }],
  });

  it('returns the name of the regra ativa that move card for the funil', () => {
    expect(rulesPointingTo([rule('Lead do site', true, 'f2')], 'f2')).toEqual(['Lead do site']);
  });

  it('ignora regra inativa — ela nãthe move nada hoje', () => {
    expect(rulesPointingTo([rule('Off', false, 'f2')], 'f2')).toEqual([]);
  });

  it('ignora regra that aponta for outro funil', () => {
    expect(rulesPointingTo([rule('Other', true, 'f3')], 'f2')).toEqual([]);
  });

  it('ignora action of outro tipo and jsonb malformado without quebrar', () => {


    const mess = [
      { name: 'Webhook', is_active: true, actions: [{ type: 'call_webhook', config: { url: 'x' } }] },
      { name: 'Nulo', is_active: true, actions: null },
      { name: 'String', is_active: true, actions: 'nao-e-array' },
      { name: 'Objeto', is_active: true, actions: [{ config: 'nao-e-objeto' }] },
    ];
    expect(rulesPointingTo(mess, 'f2')).toEqual([]);
  });

  it('nãthe repete the name when the mesma regra cita the funil in duas theções', () => {
    const twoActions = {
      name: 'Dupla',
      is_active: true,
      actions: [
        { type: 'create_or_move_lead', config: { pipeline_id: 'f2', stage_id: 's1' } },
        { type: 'create_or_move_lead', config: { pipeline_id: 'f2', stage_id: 's2' } },
      ],
    };
    expect(rulesPointingTo([twoActions], 'f2')).toEqual(['Dupla']);
  });
});

describe('ETAPAS_INICIAIS', () => {
  it('tem exatamente the etapa of ganho and the of perda', () => {


    expect(INITIAL_STAGES.filter((e) => e.is_won)).toHaveLength(1);
    expect(INITIAL_STAGES.filter((e) => e.is_lost)).toHaveLength(1);
  });

  it('none etapa é of ganho and perda to the same time (crm_stages_won_lost_mutex)', () => {
    expect(INITIAL_STAGES.some((e) => e.is_won && e.is_lost)).toBe(false);
  });

  it('the slugs respeitam crm_stages_slug_format and nãthe if repetem', () => {
    const slugs = INITIAL_STAGES.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9_-]{2,40}$/);
  });
});
