import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Trava (09/12/2026): o envio em lote do SAC gravava a mensagem igual à escrita à mão (origem 'humano', sem
// marca). Em 09/12, cerca de 2.483 das 5.430 mensagens "de pessoa" eram de lote. A vez da equipe do agente SDR
// só vale para mensagem à mão, então o lote precisa sair marcado da tela e chegar marcado ao banco.
const ler = (caminho: string) => readFileSync(resolve(process.cwd(), caminho), 'utf8');

describe('envio em lote sai marcado (metadata.em_lote)', () => {
  it('a tela de lote do SAC manda em_lote em todo envio', () => {
    const tela = ler('src/components/crm-comercial/sac-v2/SacV2EnviarLote.tsx');
    const montador = tela.split('const para = (d: DestinatarioLote')[1]?.split('});')[0] ?? '';
    expect(montador).toContain('em_lote: true');
  });

  it('a edge grava a marca nas duas rotas (Meta e linha WhatsApp Web)', () => {
    const edge = ler('supabase/functions/crm-whatsapp-send/index.ts');
    expect(edge).toContain("...(em_lote === true ? { em_lote: true } : {})");
    expect(edge).toContain('...(p.emLote ? { em_lote: true } : {})');
    expect(edge).toContain('emLote: em_lote === true');
  });
});
