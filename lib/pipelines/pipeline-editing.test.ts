import { describe, expect, it } from 'vitest';
import {
  ETAPAS_INICIAIS,
  nomeOcupadoPorAtivo,
  podeExcluirDeVez,
  regrasQueApontamPara,
  updatesDeMarcaExclusiva,
  updatesDePadrao,
  validarArquivamento,
  validarNomeDeFunil,
  type DependenciasDoFunil,
  type FunilEditavel,
} from './pipeline-editing';

const pipelines: FunilEditavel[] = [
  { id: 'f1', name: 'Orders', slug: 'pedidos', position: 1000, is_default: true, is_archived: false },
  { id: 'f2', name: 'Clínica', slug: 'clinica', position: 2000, is_default: false, is_archived: false },
  { id: 'f3', name: 'Pós venda', slug: 'pos_venda', position: 3000, is_default: false, is_archived: false },
];

const withoutDependency: DependenciasDoFunil = { negocios: 0, fontesDeWebhook: [], regrasAtivas: [] };

describe('validarNomeDeFunil', () => {
  it('rejection name vazio and name só of espaçthe', () => {
    expect(validarNomeDeFunil('', pipelines, null).ok).toBe(false);
    expect(validarNomeDeFunil('   ', pipelines, null).ok).toBe(false);
  });

  it('rejection name repetido, citando the funil that já existe', () => {
    const r = validarNomeDeFunil('Clínica', pipelines, null);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Clínica/);
  });

  it('aceita the próprio name to the renomear', () => {
    expect(validarNomeDeFunil('Clínica', pipelines, 'f2').ok).toBe(true);
  });

  it('dobra acento and espaçthe internal — "Pos  venda" é the same funil that "Pós venda"', () => {
    expect(validarNomeDeFunil('Pos  venda', pipelines, null).ok).toBe(false);
  });

  it('funil arquivado nãthe bloqueia the name — ele saiu of the lista', () => {

    const withArchived = [
      ...pipelines,
      { id: 'f9', name: 'Antigo', slug: 'antigo', position: 4000, is_default: false, is_archived: true },
    ];
    expect(validarNomeDeFunil('Antigo', withArchived, null).ok).toBe(true);
  });
});

describe('validarArquivamento', () => {
  it('rejection arquivar the único funil ativo — the Kanban ficaria without quadro', () => {
    const onlyOne = [pipelines[0]!];
    const r = validarArquivamento(onlyOne, 'f1', withoutDependency);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Orders/);
  });

  it('rejection arquivar the funil padrãthe, mandando eleger outro before', () => {


    const r = validarArquivamento(pipelines, 'f1', withoutDependency);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Default/i);
  });

  it('rejection when é destino of fonte of webhook, NOMEANDO the fonte', () => {


    const r = validarArquivamento(pipelines, 'f2', { ...withoutDependency, fontesDeWebhook: ['Landing page'] });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Landing page/);
  });

  it('rejection when the regra of automaçãthe ativa aponta for ele, NOMEANDO the regra', () => {


    const r = validarArquivamento(pipelines, 'f2', { ...withoutDependency, regrasAtivas: ['Lead do site'] });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Lead do site/);
  });

  it('permite arquivar funil with negócios — the histórico continues of pé', () => {
    expect(validarArquivamento(pipelines, 'f2', { ...withoutDependency, negocios: 42 }).ok).toBe(true);
  });

  it('rejection funil that nãthe é of the lista, mandando recarregar', () => {
    expect(validarArquivamento(pipelines, 'inexistente', withoutDependency).ok).toBe(false);
  });

  it('when é the único and é the padrãthe, explica the unicidade — é what the usuário pode resolver', () => {

    const onlyOne = [pipelines[0]!];
    const r = validarArquivamento(onlyOne, 'f1', withoutDependency);
    expect(r.ok === false && r.erro).toMatch(/«Orders» is the only active pipeline\./i);
  });

  it('rejection arquivar the funil of clientes when none outro está marcado (#2559)', () => {
    const withBrand = pipelines.map((f) => (f.id === 'f2' ? { ...f, is_client_pipeline: true } : f));
    const r = validarArquivamento(withBrand, 'f2', withoutDependency);
    expect(r.ok).toBe(false);
    const error = r.ok === false ? r.erro : '';
    expect(error).toMatch(/client pipeline/);
    expect(error).toMatch(/Mark ANOTHER pipeline as the client pipeline before archiving this one\./);

    expect(error).toContain('{nome}');
  });

  it('with OUTRO já marcado, the arquivamento continues liberado (#2559)', () => {
    const withTwo = pipelines.map((f) => ({ ...f, is_client_pipeline: f.id === 'f2' || f.id === 'f3' }));
    expect(validarArquivamento(withTwo, 'f2', withoutDependency).ok).toBe(true);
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
    expect(nomeOcupadoPorAtivo(list, 'f9')).toBe('Antigo');
    expect(nomeOcupadoPorAtivo([...pipelines.slice(0, 2), { ...pipelines[2]!, is_archived: true }], 'f3')).toBeNull();
  });

  it('the próprio funil arquivado nãthe colide consigo same, and without funil nãthe há name', () => {
    const archived = { ...pipelines[2]!, is_archived: true };
    expect(nomeOcupadoPorAtivo([...pipelines.slice(0, 2), archived], 'f3')).toBeNull();
    expect(nomeOcupadoPorAtivo(pipelines, 'inexistente')).toBeNull();
  });
});

describe('podeExcluirDeVez', () => {
  it('rejection excluir funil with negócios, oferecendo arquivar', () => {
    const r = podeExcluirDeVez(pipelines, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Archive/i);
  });

  it('funil ATIVO with negócios → continues mandando arquivar, that é the porta certa of quem tem lista viva', () => {
    const r = podeExcluirDeVez(pipelines, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Archive instead of deleting — the pipeline leaves the list and nothing is lost\./);
  });

  it('funil JÁ arquivado with negócios → the rejection nãthe manda arquivar of novo', () => {
    const archivedLocal = pipelines.map((f) => (f.id === 'f2' ? { ...f, is_archived: true } : f));
    const r = podeExcluirDeVez(archivedLocal, 'f2', { ...withoutDependency, negocios: 3 });
    expect(r.ok).toBe(false);
    const error = r.ok === false ? r.erro : '';
    expect(error).not.toMatch(/Arquive em vez de excluir/);
    expect(error).toMatch(/It's already archived, so archiving again doesn't solve it:/i);
    expect(error).toMatch(/unarchive it and resolve the deals before deleting\./i);
    expect(error).toMatch(/3 negócios/);
  });

  it('permite excluir the funil criado by engano — zero of tudo', () => {
    expect(podeExcluirDeVez(pipelines, 'f2', withoutDependency).ok).toBe(true);
  });

  it('herda every rejection of the arquivamento — excluir é more grave, NEVER more permissivo', () => {
    expect(podeExcluirDeVez(pipelines, 'f1', withoutDependency).ok).toBe(false);
    expect(podeExcluirDeVez(pipelines, 'f2', { ...withoutDependency, fontesDeWebhook: ['LP'] }).ok).toBe(false);
    expect(podeExcluirDeVez(pipelines, 'f2', { ...withoutDependency, regrasAtivas: ['R'] }).ok).toBe(false);
  });
});

describe('updatesDePadrao', () => {
  it('libera the padrãthe anterior before of marcar the novo', () => {


    const updates = updatesDePadrao(pipelines, 'f2');
    expect(updates).toEqual([
      { pipelineId: 'f1', patch: { is_default: false } },
      { pipelineId: 'f2', patch: { is_default: true } },
    ]);
  });

  it('nãthe emite nada when the funil já é the padrãthe', () => {
    expect(updatesDePadrao(pipelines, 'f1')).toEqual([]);
  });

  it('without padrãthe anterior, só marca the novo', () => {
    const withoutDefault = pipelines.map((f) => ({ ...f, is_default: false }));
    expect(updatesDePadrao(withoutDefault, 'f2')).toEqual([{ pipelineId: 'f2', patch: { is_default: true } }]);
  });

  it('libera the padrãthe anterior same ARQUIVADO — the índice nãthe recorta arquivado', () => {
    const archivedWasDefault = [
      { id: 'fz', name: 'Velho', slug: 'velho', position: 500, is_default: true, is_archived: true },
      { ...pipelines[1]!, is_default: false },
    ];
    expect(updatesDePadrao(archivedWasDefault, 'f2')).toEqual([
      { pipelineId: 'fz', patch: { is_default: false } },
      { pipelineId: 'f2', patch: { is_default: true } },
    ]);
  });

  it('nãthe emite nada for funil that nãthe está in the lista', () => {
    expect(updatesDePadrao(pipelines, 'inexistente')).toEqual([]);
  });
});

describe('updatesDeMarcaExclusiva — funil of clientes', () => {
  const withCustomers: FunilEditavel[] = [
    { ...pipelines[0]!, is_client_pipeline: false },
    { ...pipelines[1]!, is_client_pipeline: true },
    { ...pipelines[2]!, is_client_pipeline: false },
  ];

  it('libera the anterior before of marcar the novo', () => {
    expect(updatesDeMarcaExclusiva(withCustomers, 'f3', 'is_client_pipeline')).toEqual([
      { pipelineId: 'f2', patch: { is_client_pipeline: false } },
      { pipelineId: 'f3', patch: { is_client_pipeline: true } },
    ]);
  });

  it('nãthe emite nada when the funil já é the of clientes', () => {
    expect(updatesDeMarcaExclusiva(withCustomers, 'f2', 'is_client_pipeline')).toEqual([]);
  });

  it('none anterior (the estado of every instalaçãthe nova) — só marca the novo', () => {
    expect(updatesDeMarcaExclusiva(pipelines, 'f2', 'is_client_pipeline')).toEqual([
      { pipelineId: 'f2', patch: { is_client_pipeline: true } },
    ]);
  });

  it('the same funil pode ser padrãthe and of clientes — nada prevents', () => {
    // A organização que tem UM funil só é o caso comum de instalação nova.

    expect(updatesDeMarcaExclusiva(pipelines, 'f1', 'is_client_pipeline')).toEqual([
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
    expect(regrasQueApontamPara([rule('Lead do site', true, 'f2')], 'f2')).toEqual(['Lead do site']);
  });

  it('ignora regra inativa — ela nãthe move nada hoje', () => {
    expect(regrasQueApontamPara([rule('Off', false, 'f2')], 'f2')).toEqual([]);
  });

  it('ignora regra that aponta for outro funil', () => {
    expect(regrasQueApontamPara([rule('Other', true, 'f3')], 'f2')).toEqual([]);
  });

  it('ignora action of outro tipo and jsonb malformado without quebrar', () => {


    const mess = [
      { name: 'Webhook', is_active: true, actions: [{ type: 'call_webhook', config: { url: 'x' } }] },
      { name: 'Nulo', is_active: true, actions: null },
      { name: 'String', is_active: true, actions: 'nao-e-array' },
      { name: 'Objeto', is_active: true, actions: [{ config: 'nao-e-objeto' }] },
    ];
    expect(regrasQueApontamPara(mess, 'f2')).toEqual([]);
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
    expect(regrasQueApontamPara([twoActions], 'f2')).toEqual(['Dupla']);
  });
});

describe('ETAPAS_INICIAIS', () => {
  it('tem exatamente the etapa of ganho and the of perda', () => {


    expect(ETAPAS_INICIAIS.filter((e) => e.is_won)).toHaveLength(1);
    expect(ETAPAS_INICIAIS.filter((e) => e.is_lost)).toHaveLength(1);
  });

  it('none etapa é of ganho and perda to the same time (crm_stages_won_lost_mutex)', () => {
    expect(ETAPAS_INICIAIS.some((e) => e.is_won && e.is_lost)).toBe(false);
  });

  it('the slugs respeitam crm_stages_slug_format and nãthe if repetem', () => {
    const slugs = ETAPAS_INICIAIS.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9_-]{2,40}$/);
  });
});
