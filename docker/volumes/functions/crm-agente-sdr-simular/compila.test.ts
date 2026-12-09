import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

// 09/12/2026: o simulador ficou um dia sem compilar. Um commit do agente (08/12) tirou duas exportações de
// regrasV2.ts e o simulador seguia importando as duas; os testes passavam porque simulam os módulos. Aqui as
// duas edges são montadas de verdade, como no deploy: import que não existe reprova.
const pastaDasEdges = join(dirname(fileURLToPath(import.meta.url)), '..');

async function errosAoMontar(edge: string): Promise<string[]> {
  const r = await build({
    entryPoints: [join(pastaDasEdges, edge, 'index.ts')],
    bundle: true, write: false, platform: 'neutral', format: 'esm', logLevel: 'silent',
    external: ['npm:*', 'https://*', 'jsr:*', 'node:*'],
  }).catch((e: { errors?: { text: string }[] }) => ({ errors: e.errors ?? [{ text: String(e) }] }));
  return (r.errors ?? []).map((e) => e.text);
}

describe('as edges do agente montam sem import quebrado', () => {
  it.each(['crm-agente-sdr', 'crm-agente-sdr-simular'])('%s', async (edge) => {
    expect(await errosAoMontar(edge)).toEqual([]);
  }, 60_000);
});
