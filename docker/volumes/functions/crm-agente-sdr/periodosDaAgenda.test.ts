// @vitest-environment node
// Trava do corte dos períodos da agenda (14/12/2026): a noite começa às 18h e o corte mora em UM arquivo.
// Caso que gerou: o lead disse "só consigo à noite", o 18h estava livre e a resposta foi "hoje à noite não tenho vaga".
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cabeNoPeriodo, janelaDoPeriodo, janelaDoPeriodoEmHora, PERIODOS_EM_TEXTO, periodoDe } from './periodosDaAgenda.ts';
import { cabeNaRestricao } from './followupToques.ts';
import { FERRAMENTAS } from './tools-luna.ts';

const AQUI = join(process.cwd(), 'supabase/functions/crm-agente-sdr');
const ler = (caminho: string) => readFileSync(caminho, 'utf8');

describe('períodos da agenda', () => {
  it('18h é noite; 17h30 é tarde; 12h é tarde; 11h30 é manhã', () => {
    expect(cabeNoPeriodo(18 * 60, 'noite')).toBe(true);
    expect(cabeNoPeriodo(18 * 60, 'tarde')).toBe(false);
    expect(cabeNoPeriodo(17 * 60 + 30, 'tarde')).toBe(true);
    expect(cabeNoPeriodo(12 * 60, 'tarde')).toBe(true);
    expect(cabeNoPeriodo(11 * 60 + 30, 'manha')).toBe(true);
    expect(janelaDoPeriodo('noite')).toEqual([18 * 60, 24 * 60]);
  });

  it('nenhum horário cai em dois períodos (o fim em hora é inclusivo e para um minuto antes)', () => {
    expect(janelaDoPeriodoEmHora('manha')).toEqual(['00:00', '11:59']);
    expect(janelaDoPeriodoEmHora('tarde')).toEqual(['12:00', '17:59']);
    expect(janelaDoPeriodoEmHora('noite')).toEqual(['18:00', '23:59']);
  });

  it('lê o período como a IA escreve', () => {
    expect(periodoDe('Manhã')).toBe('manha');
    expect(periodoDe('noite')).toBe('noite');
    expect(periodoDe('qualquer')).toBeNull();
    expect(periodoDe(undefined)).toBeNull();
  });

  it('o toque de horário usa o mesmo corte: quem pediu noite aceita o 18h', () => {
    expect(cabeNaRestricao('18:00', { periodo: 'noite' })).toBe(true);
    expect(cabeNaRestricao('18:00', { periodo: 'tarde' })).toBe(false);
    expect(cabeNaRestricao('17:30', { periodo: 'noite' })).toBe(false);
  });

  it('a descrição que a IA lê em toda ferramenta de agenda diz o mesmo corte', () => {
    expect(PERIODOS_EM_TEXTO).toBe('manha = antes de 12h; tarde = de 12h até antes de 18h; noite = a partir de 18h');
    const descricoes = Object.values(FERRAMENTAS)
      .map((f) => String((f.parameters.properties?.periodo_desejado as any)?.description ?? ''))
      .filter(Boolean);
    expect(descricoes.length).toBeGreaterThan(0);
    for (const d of descricoes) expect(d).toContain(PERIODOS_EM_TEXTO);
  });

  it('a sdr-api (outra função, não importa daqui) corta no mesmo ponto', () => {
    const api = ler(join(process.cwd(), 'supabase/functions/sdr-api/index.ts'));
    expect(api).toContain("deH = '12:00:00'; ateH = '17:59:59'");
    expect(api).toContain("deH = '18:00:00'; ateH = '23:59:59'");
  });

  it('ninguém mais escreve o corte antigo das 19h à mão', () => {
    const antigos = [/19 \* 60/, /noite = a partir de 19h/, /noite \(após 19h\)/, /'19:00', '23:59'/, /fim > 1140/];
    const fontes = readdirSync(AQUI).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join(AQUI, f));
    fontes.push(join(process.cwd(), 'supabase/functions/crm-agente-sdr-simular/simulacao.ts'));
    const achados = fontes.flatMap((f) => antigos.filter((re) => re.test(ler(f))).map((re) => `${f}: ${re}`));
    expect(achados).toEqual([]);
  });
});
