import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { moverCardParaSemInteresse } from './semInteresseNoSac.ts';

describe('card do desinteresse vai para a etapa "Sem interesse" (09/12/2026)', () => {
  it('chama a função do banco com o telefone e devolve quantos cards moveu', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { ok: true, movidos: 1 }, error: null });
    expect(await moverCardParaSemInteresse({ rpc }, '5546999990000')).toBe(1);
    expect(rpc).toHaveBeenCalledWith('crm_agente_sac_sem_interesse', { p_telefone: '5546999990000' });
  });

  it('falha do banco não vira erro da ferramenta: a pausa e o arquivamento já valeram', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await moverCardParaSemInteresse({ rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'x' } }) }, '1')).toBe(0);
    expect(await moverCardParaSemInteresse({ rpc: vi.fn().mockRejectedValue(new Error('rede')) }, '1')).toBe(0);
    expect(erro).toHaveBeenCalledTimes(2);
    erro.mockRestore();
  });

  it('só o desinteresse move o card; quem sai por falta de graduação não vai para a etapa', () => {
    const tools = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'tools.ts'), 'utf8');
    const chamadas = tools.split('moverCardParaSemInteresse(').length - 1;
    expect(chamadas).toBe(1);
    expect(tools).toContain("input.tipo === 'nao_perturbe' ? await moverCardParaSemInteresse(supabase, ctx.telefone) : 0");
  });
});
