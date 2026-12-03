// Trava contra o agente se espalhar (03/12/2026, plano conjunto, "uma porta só").
//
// Outras pastas de `supabase/functions` importam arquivo de dentro do agente direto, por caminho. Cada
// import desses é um lugar que quebra sem aviso quando o agente muda por dentro. `vizinhos.json` é a
// foto do que já é usado hoje, por pasta. A lista só pode DIMINUIR:
//  · import novo de arquivo interno por uma pasta vizinha reprova aqui;
//  · import que deixou de existir tem de sair da lista (senão ela mente).
// Precisa mesmo de algo do agente em outra pasta? O caminho certo é a porta do agente (um arquivo que
// lista o que é público), que chega com as fases do plano. Até lá, acrescentar na lista é decisão
// consciente: fica no diff e na revisão.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import registrado from './vizinhos.json';

const AGENTE = 'crm-agente-sdr';
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const RE_IMPORTA_O_AGENTE = /['"](?:\.\.\/)+crm-agente-sdr\/([\w\-./]+?)(?:\.ts)?['"]/g;

function arquivosTs(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) return nome === 'node_modules' ? [] : arquivosTs(caminho);
    return nome.endsWith('.ts') ? [caminho] : [];
  });
}

function usoAtual(): Record<string, string[]> {
  const uso: Record<string, string[]> = {};
  for (const pasta of readdirSync(raiz).sort()) {
    if (pasta === AGENTE || !statSync(join(raiz, pasta)).isDirectory()) continue;
    const usados = new Set<string>();
    for (const arquivo of arquivosTs(join(raiz, pasta))) {
      for (const m of readFileSync(arquivo, 'utf8').matchAll(RE_IMPORTA_O_AGENTE)) usados.add(m[1]);
    }
    if (usados.size) uso[pasta] = [...usados].sort();
  }
  return uso;
}

describe('pastas vizinhas só usam do agente o que já está registrado', () => {
  const atual = usoAtual();
  const lista = registrado as Record<string, string[]>;

  it('nenhum import novo de arquivo interno do agente', () => {
    const novos = Object.entries(atual).flatMap(([pasta, arquivos]) =>
      arquivos.filter((a) => !(lista[pasta] ?? []).includes(a)).map((a) => `${pasta} → ${AGENTE}/${a}`));
    expect(novos, 'import novo de dentro do agente por outra pasta (ver o topo deste arquivo)').toEqual([]);
  });

  it('a lista não guarda import que já saiu', () => {
    const sobrando = Object.entries(lista).flatMap(([pasta, arquivos]) =>
      arquivos.filter((a) => !(atual[pasta] ?? []).includes(a)).map((a) => `${pasta} → ${AGENTE}/${a}`));
    expect(sobrando, 'tire estas linhas de vizinhos.json: o import não existe mais').toEqual([]);
  });
});
