import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: {} }));

import { parseFollowupClassification, parsePlanoDeEsperas } from './followup-flow-classify';

describe('parseFollowupClassification', () => {
  it('extracts a class that is literally in the allowed list', () => {
    expect(parseFollowupClassification('{"class": "hot"}', ['hot', 'cold'])).toBe('hot');
  });

  it('tolerates prose/code-fence around the JSON', () => {
    const text = 'Aqui está:\n```json\n{"class": "cold"}\n```\nEspero ter ajudado.';
    expect(parseFollowupClassification(text, ['hot', 'cold'])).toBe('cold');
  });

  it('rejects a class outside the allowed list — never guesses', () => {
    expect(parseFollowupClassification('{"class": "mystery"}', ['hot', 'cold'])).toBeNull();
  });

  it('returns null when there is no JSON at all', () => {
    expect(parseFollowupClassification('desculpe, não sei responder', ['hot', 'cold'])).toBeNull();
  });

  it('returns null on malformed JSON', () => {
    expect(parseFollowupClassification('{"class": "hot"', ['hot', 'cold'])).toBeNull();
  });
});

describe('parsePlanoDeEsperas', () => {
  const ofFlow = ['w1', 'w2'];

  it('extracts one wait per node in model response order', () => {
    const text = '{"esperas": [{"node_id": "w1", "aguardar_ms": 900000, "motivo": "lead engajado"}]}';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([
      { node_id: 'w1', aguardar_ms: 900_000, motivo: 'lead engajado' },
    ]);
  });

  it('tolerates prose/code fences surrounding JSON', () => {
    const text = 'Claro:\n```json\n{"esperas": [{"node_id": "w2", "aguardar_ms": 3600000, "motivo": "ok"}]}\n```';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([{ node_id: 'w2', aguardar_ms: 3_600_000, motivo: 'ok' }]);
  });

  it('discards node_id absent from the flow; the model cannot invent nodes', () => {
    const text = '{"esperas": [{"node_id": "fantasma", "aguardar_ms": 900000, "motivo": "x"}]}';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([]);
  });

  it('discards waits with unreadable aguardar_ms; the node uses its maximum, not an invented number', () => {
    const text = '{"esperas": [{"node_id": "w1", "aguardar_ms": "amanhã", "motivo": "x"}]}';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([]);
  });

  it('retains waits without a reason: the instant is essential, the phrase is optional', () => {
    const text = '{"esperas": [{"node_id": "w1", "aguardar_ms": 900000}]}';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([
      { node_id: 'w1', aguardar_ms: 900_000, motivo: 'the model didn\'t explain the choice' },
    ]);
  });

  it('ignores repeated nodes; the first proposal wins', () => {
    const text =
      '{"esperas": [{"node_id": "w1", "aguardar_ms": 900000, "motivo": "primeira"}, {"node_id": "w1", "aguardar_ms": 60000, "motivo": "segunda"}]}';
    expect(parsePlanoDeEsperas(text, ofFlow)).toEqual([
      { node_id: 'w1', aguardar_ms: 900_000, motivo: 'primeira' },
    ]);
  });

  it('returns empty when there is no JSON', () => {
    expect(parsePlanoDeEsperas('talvez semana que vem', ofFlow)).toEqual([]);
  });

  it('returns empty when JSON lacks the waits list', () => {
    expect(parsePlanoDeEsperas('{"proposed_at": "2026-07-25T14:00:00.000Z"}', ofFlow)).toEqual([]);
  });
});
