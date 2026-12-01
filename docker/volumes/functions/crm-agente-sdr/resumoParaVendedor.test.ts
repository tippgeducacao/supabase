import { describe, expect, it } from 'vitest';
import { resumoParaVendedor } from './resumoParaVendedor';

describe('resumo que o vendedor recebe quando a IA agenda', () => {
  it('monta objetivo, trabalho e observações a partir do que a IA já gravou', () => {
    const r = resumoParaVendedor({
      objetivos_profissionais: 'quer abrir atendimento integrativo na clínica',
      situacao_trabalho_atual: 'clínica própria de pequenos animais',
      vinculo_trabalho: 'autônoma',
      formacao_academica: 'Medicina Veterinária',
      jornada: {
        coleta: { graduacao: 'Medicina Veterinária', graduacao_concluida: 'sim', tempo_formacao: 'há 3 anos', area_atuacao: 'cães e gatos', atua_na_area: 'sim' },
        objecoes: { preco: 2, tempo: 1, nenhuma: 0 },
        cronograma: { enviado_em: '2026-11-30T19:30:00Z' },
      },
    });
    expect(r.principal_dor_objetivo).toBe('quer abrir atendimento integrativo na clínica');
    expect(r.local_trabalho).toBe('clínica própria de pequenos animais');
    expect(r.observacoes).toBe([
      'Resumo da IA (conversa no WhatsApp):',
      '• Formação: Medicina Veterinária (concluída, há 3 anos)',
      '• Atua: cães e gatos · autônoma (na área da pós)',
      '• Objetivo: quer abrir atendimento integrativo na clínica',
      '• Objeções que a IA tratou: preco (2x), tempo',
      '• Cronograma enviado em 30/11',
    ].join('\n'));
  });

  it('sem nada gravado, manda vazio (a reunião é marcada igual)', () => {
    expect(resumoParaVendedor({})).toEqual({ principal_dor_objetivo: null, local_trabalho: null, observacoes: null });
    expect(resumoParaVendedor(null)).toEqual({ principal_dor_objetivo: null, local_trabalho: null, observacoes: null });
  });

  it('o tempo de formação sai como a IA gravou (caso real de 30/11: "formou-se em agosto")', () => {
    const r = resumoParaVendedor({ jornada: { coleta: { graduacao: 'Medicina Veterinária', graduacao_concluida: 'sim', tempo_formacao: 'formou-se em agosto' } } });
    expect(r.observacoes).toContain('• Formação: Medicina Veterinária (concluída, formou-se em agosto)');
  });

  it('só formação do formulário: ainda ajuda o vendedor', () => {
    const r = resumoParaVendedor({ formacao_academica: 'Zootecnia' });
    expect(r.observacoes).toContain('Formação: Zootecnia');
    expect(r.principal_dor_objetivo).toBeNull();
  });

  it('texto longo é cortado e quebras viram espaço', () => {
    const r = resumoParaVendedor({ objetivos_profissionais: 'a\n\nb'.repeat(400) });
    expect(r.principal_dor_objetivo!.length).toBeLessThanOrEqual(500);
    expect(r.principal_dor_objetivo).not.toContain('\n');
  });
});
