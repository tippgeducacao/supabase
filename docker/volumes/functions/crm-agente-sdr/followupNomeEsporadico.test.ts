import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { falaDaPos, falaDoHorario, nomeDaVez } from './followupToques';

// O nome vai de vez em quando (11/12/2026, pedido do Gustavo): todo toque abria com "Fulano, …" e ficava robótico.
describe('nome do lead no follow-up: um toque a cada três', () => {
  it('o nome é da vez só no 3º e no 6º toque do ciclo', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((t) => nomeDaVez('Ana', t))).toEqual(['', '', 'Ana', '', '', 'Ana', '']);
  });

  it('fora da vez as falas prontas saem sem o nome na frente', () => {
    expect(falaDaPos(nomeDaVez('Ana', 2))).toBe('vc já tem alguma pós ou seria a sua primeira?');
    const horarios = [{ data: '2026-12-11', dia_semana: 'sexta-feira', horario: '14:00', display: '14h', vendedor_id: 'v', vendedor_nome: 'x' }] as any;
    const fala = falaDoHorario({ horarios, hojeIso: '2026-12-11', nome: nomeDaVez('Ana', 1), pos: '', conviteFeito: true });
    expect(fala.startsWith('pra sua conversa com o monitor')).toBe(true);
  });

  it('o motor decide o nome num lugar só, e o modelo do toque é avisado quando ele não é da vez', () => {
    const fonte = readFileSync(join(__dirname, 'followup.ts'), 'utf8');
    expect(fonte).toMatch(/\? nomeDaVez\(nomeDoCadastro, tentativaAtual\) : nomeDoCadastro;/);
    expect(fonte).toMatch(/nome \|\| \(nomeDoCadastro \? NOME_FORA_DA_VEZ :/);
  });
});
