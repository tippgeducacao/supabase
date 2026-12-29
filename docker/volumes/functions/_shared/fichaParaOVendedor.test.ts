import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { FichaDoLead } from './fichaDoLead';
import { fatoDaFicha, fichaEmTexto, lerFichaDoLead } from './fichaParaOVendedor';

const AGORA = new Date('2026-12-29T15:00:00Z');
const FICHA: FichaDoLead = {
  coleta: { graduacao: 'Medicina Veterinária', graduacao_concluida: 'sim', atualizado_em: '2026-12-01T12:00:00Z' },
  cadastro: { curso_interesse: 'Felinos', area_e_formacao: true },
  extraido: { fala_em: '2026-12-22T15:00:00Z', campos: { possui_pos: { valor: 'sim', trecho: 'já estou matriculada em outra pós' } } },
  reunioes: [{ data: '2026-12-20T13:00:00Z', status: 'realizado', resultado: 'compareceu_nao_comprou', motivo: 'achou_caro', pos: 'PÓS | SANIDADE AVÍCOLA', valor_final: 13600, local_trabalho: 'Cooperativa' }],
};

describe('a ficha em texto para a IA que ajuda o vendedor', () => {
  it('traz o que a tela mostra, com fonte, e com o valor já ofertado', () => {
    const t = fichaEmTexto(FICHA, AGORA);
    expect(t).toContain('- Já está em outra pós: "já estou matriculada em outra pós"');
    expect(t).toContain('- Graduação: Medicina Veterinária (contou à IA · 01/12)');
    expect(t).toContain('- Onde trabalha: Cooperativa (reunião de 20/12)');
    expect(t).toContain('- Pós de interesse: Sanidade Avícola');
    expect(t).toContain('- Por que não comprou: Achou caro');
    expect(t).toContain('- Proposta feita: R$ 13.600,00');
    expect(t).not.toMatch(/null|undefined/);
  });

  it('o copiloto de reunião recebe a mesma ficha, sem dinheiro', () => {
    const f = { ...FICHA, coleta: { ...FICHA.coleta, parcela_desejada: 'R$ 350' } } as FichaDoLead;
    const t = fichaEmTexto(f, AGORA, true);
    expect(t).toContain('- Por que não comprou: Achou caro');
    expect(t).not.toMatch(/R\$|Proposta feita|Parcela que cabe/);
    expect(readFileSync(new URL('../copiloto-reuniao/index.ts', import.meta.url), 'utf8')).toContain('fichaEmTexto(ficha, new Date(), true)');
  });

  it('sem ficha, texto vazio; um fato sai pelo nome da linha', () => {
    expect(fichaEmTexto(null)).toBe('');
    expect(fatoDaFicha(FICHA, 'Onde trabalha', AGORA)).toBe('Cooperativa');
    expect(fatoDaFicha(FICHA, 'Parcela que cabe', AGORA)).toBe('');
    expect(fatoDaFicha(null, 'Onde trabalha')).toBe('');
  });

  it('lê pela porta do contato (que confere o acesso) e não derruba quem chama', async () => {
    const rpc = vi.fn(async () => ({ data: FICHA, error: null }));
    expect(await lerFichaDoLead({ rpc }, 'lead-1')).toBe(FICHA);
    expect(rpc).toHaveBeenCalledWith('crm_ficha_contato', { p_lead_id: 'lead-1' });
    expect(await lerFichaDoLead({ rpc: async () => ({ data: null, error: { message: 'x' } }) }, 'lead-1')).toBeNull();
    expect(await lerFichaDoLead({ rpc }, null)).toBeNull();
  });
});

describe('ninguém mais chama a formação de interesse', () => {
  it.each(['mimosa-analise/index.ts', 'recontato-analise/index.ts', 'copiloto-reuniao/index.ts', 'copiloto-reuniao/logica.ts', '../../src/components/comercial-v2/copiloto/CopilotoVendasPage.tsx'])('%s', (arquivo) => {
    const codigo = readFileSync(new URL(`../${arquivo}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    expect(codigo).not.toContain('area_interesse');
  });

  it('o SAC antigo lê a formação pela regra única', () => {
    const sql = readFileSync(new URL('../../migrations/20261230160000_sac_antigo_le_a_formacao_certa.sql', import.meta.url), 'utf8');
    expect(sql).toContain('public.crm_lead_formacao(led.profissao, led.area_interesse))');
  });
});
