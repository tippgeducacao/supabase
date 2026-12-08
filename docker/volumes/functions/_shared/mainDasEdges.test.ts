// Trava do serviço principal das edges (`supabase/functions/main/index.ts`), 08/12/2026.
//
// O limite de CPU do edge-runtime é do worker inteiro, somado entre os pedidos que ele atende e o trabalho em
// segundo plano. Sem valor explícito vale o padrão do runtime (1 s aposenta, 2 s mata): em 08/12 isso matou
// 161 rodadas do Agente SDR sem evento. Este teste reprova a volta ao padrão.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const aqui = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(aqui, '..', 'main', 'index.ts'), 'utf-8');

const numero = (nome: string): number => {
  const achado = main.match(new RegExp(`const ${nome} = ([0-9 *]+)$`, 'm'));
  if (!achado) throw new Error(`${nome} não está definido como número no main`);
  return achado[1].split('*').reduce((total, parte) => total * Number(parte.trim()), 1);
};

const criacaoDoWorker = main.slice(main.indexOf('EdgeRuntime.userWorkers.create({'));
const opcoes = criacaoDoWorker.slice(0, criacaoDoWorker.indexOf('})'));

describe('main das edges: limites do worker', () => {
  it('define o limite de CPU, com folga para o worker que atende várias rodadas', () => {
    expect(numero('cpuTimeSoftLimitMs')).toBeGreaterThanOrEqual(10_000);
    expect(numero('cpuTimeHardLimitMs')).toBeGreaterThanOrEqual(2 * numero('cpuTimeSoftLimitMs'));
  });

  it('entrega os dois limites ao runtime na criação do worker', () => {
    expect(opcoes).toMatch(/^\s*cpuTimeSoftLimitMs,$/m);
    expect(opcoes).toMatch(/^\s*cpuTimeHardLimitMs,$/m);
  });

  it('mantém a vida de 5 min do worker (a troca a quente do deploy conta com ela) e não força worker novo', () => {
    expect(numero('workerTimeoutMs')).toBe(5 * 60 * 1000);
    expect(opcoes).toMatch(/^\s*workerTimeoutMs,$/m);
    expect(opcoes).not.toMatch(/forceCreate/);
  });
});
