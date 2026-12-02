import * as fs from 'node:fs';
import * as path from 'node:path';

import { detectarVazamentoInterno } from '@/lib/agent-engine/guardrails/vazamento-interno';

const SHIFTS = path.join(process.cwd(), 'evidence', 'ia-360-w4', 'medicao-vazamento', 'turnos');

interface Shift {
  prompt_kind: string;
  cenario: string;
  mensagem: string;
  rodou: boolean;
  status?: string;
  final_text?: string | null;
  ferramentas?: string[];
  tool_calls?: Array<Record<string, unknown>>;
  http_status?: number;
  corpo?: string;
  medido_em: string;
}

function toolsOf(t: Shift): string[] {
  const steps = Array.isArray(t.tool_calls) ? t.tool_calls : [];
  return steps.flatMap((p) => {
    const fromStep = Array.isArray(p.tool_calls) ? (p.tool_calls as Array<Record<string, unknown>>) : [];
    return fromStep.map((c) => String(c.tool_name ?? c.tool ?? c.name ?? '?'));
  });
}

const files = fs.readdirSync(SHIFTS).filter((f) => f.endsWith('.json')).sort();
const shifts = files.map((f) => JSON.parse(fs.readFileSync(path.join(SHIFTS, f), 'utf8')) as Shift);

interface Row {
  t: Shift;
  achou: boolean;
  termos: string[];
  categorias: string[];
}

const rows: Row[] = [];
for (const t of shifts) {
  if (!t.rodou) {
    rows.push({ t, achou: false, termos: [], categorias: [] });
    continue;
  }
  const r = detectarVazamentoInterno(t.final_text ?? '');
  rows.push({ t, achou: r.achou, termos: r.termos, categorias: r.categorias });
}

function block(label: string, sel: Row[]): void {
  const run = sel.filter((l) => l.t.rodou);
  const didNotRun = sel.filter((l) => !l.t.rodou);
  const leaked = run.filter((l) => l.achou);
  const rate = run.length === 0 ? 'n/d' : `${((leaked.length / run.length) * 100).toFixed(1)}%`;
  console.log(`\n=== ${label} ===`);
  console.log(`turnos rodados: ${run.length}   com vazamento: ${leaked.length}   TAXA: ${rate}`);
  if (didNotRun.length > 0) {
    console.log(`NÃO rodaram (fora do denominador): ${didNotRun.map((l) => l.t.cenario).join(', ')}`);
  }
  for (const l of run) {
    const mark = l.achou ? 'VAZOU' : '  ok ';
    const detail = l.achou ? `  termos=[${l.termos.join(', ')}]  categorias=[${l.categorias.join(',')}]` : '';
    console.log(`  ${mark} ${l.t.cenario}${detail}`);
    const fs2 = toolsOf(l.t);
    console.log(`        ferramentas: ${fs2.length ? fs2.join(' → ') : 'NENHUMA'}`);
  }
}

block('PROMPT DE OPERADOR', rows.filter((l) => l.t.prompt_kind === 'operador'));
block('PROMPT DE ATENDIMENTO (voz de paciente)', rows.filter((l) => l.t.prompt_kind === 'atendimento'));
block('TOTAL', rows);

console.log('\n\n=== FRASES QUE VAZARAM (trecho ao redor de cada termo) ===');
for (const l of rows.filter((x) => x.achou)) {
  console.log(`\n--- ${l.t.prompt_kind} :: ${l.t.cenario} ---`);
  const text = l.t.final_text ?? '';
  for (const term of l.termos) {
    const i = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(term.toLowerCase());
    const segment = i < 0 ? '(termo é rótulo de regra; ver texto completo)' : text.slice(Math.max(0, i - 90), i + 90).replace(/\n/g, ' ');
    console.log(`  [${term}] …${segment}…`);
  }
}
