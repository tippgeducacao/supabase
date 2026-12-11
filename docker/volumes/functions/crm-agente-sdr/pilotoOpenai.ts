import { provedorAnthropicModelo, provedorOpenai, type ProvedorIA } from './agente.ts';
import { phoneVariants } from './conta.ts';
import { ESFORCOS_OPENAI_CONVERSA, MODELOS_OPENAI_CONVERSA, modeloOpenaiEnsaioPermitido, modeloOpenaiPermitido } from './modelosOpenai.ts';

/** Modelos da Anthropic que o piloto por telefone (`claude_modelo_piloto`) aceita. */
export const MODELOS_CLAUDE_PILOTO = ['claude-haiku-5-5', 'claude-sonnet-5', 'claude-sonnet-5-5'] as const;
const ESFORCOS_CLAUDE = ['low', 'medium', 'high'];
/** Notas do lead (perfil A/B/C + interesse 1/2/3, docs/CRM — Nota do Lead.md) que a lista `claude_notas` aceita. */
export const NOTAS_DO_LEAD = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'] as const;

/**
 * Modelo por nota do lead (04/12/2026, decisão do usuário): o lead cuja nota está em `claude_notas` é atendido
 * pelo `claude_notas_modelo` (Sonnet 5.5 por padrão), com o esforço padrão do modelo quando `claude_notas_esforco`
 * é nulo. A nota é lida em UM lugar, a função `sdr_nota_do_lead` do banco. Lista vazia = ninguém, e nenhuma
 * leitura a mais. Erro na leitura = segue a seleção de sempre (a Luna): a nota nunca deixa o lead sem resposta.
 */
export async function provedorPelaNota(supabase: any, telefone: string, config: Record<string, unknown>): Promise<ProvedorIA | null> {
  const notas = (Array.isArray(config.claude_notas) ? config.claude_notas : []).map((n) => String(n).toUpperCase())
    .filter((n) => (NOTAS_DO_LEAD as readonly string[]).includes(n));
  if (!notas.length) return null;
  try {
    const { data, error } = await supabase.rpc('sdr_nota_do_lead', { p_telefone: telefone });
    if (error) return null;
    const nota = String(data ?? '').toUpperCase();
    if (!notas.includes(nota)) return null;
    const modelo = (MODELOS_CLAUDE_PILOTO as readonly string[]).includes(String(config.claude_notas_modelo))
      ? String(config.claude_notas_modelo) : 'claude-sonnet-5-5';
    const esforco = ESFORCOS_CLAUDE.includes(String(config.claude_notas_esforco)) ? String(config.claude_notas_esforco) : null;
    return { ...provedorAnthropicModelo(modelo, esforco), origem: 'nota', nota } as ProvedorIA;
  } catch { return null; }
}

/**
 * Recontato sempre no Sonnet 5.5 (10/12/2026, decisão do usuário): o lead em `modo_recontato` (quem não compareceu
 * à reunião) é atendido pelo Sonnet 5.5 seja qual for a nota. Antes, 42% dessas rodadas saíam pelo modelo da OpenAI,
 * porque a escolha olhava só a nota. Erro na leitura = segue a seleção de sempre: nunca deixa o lead sem resposta.
 */
export async function provedorDoRecontato(supabase: any, telefone: string): Promise<ProvedorIA | null> {
  try {
    const jids = phoneVariants(telefone).map((t) => `${t}@s.whatsapp.net`);
    if (!jids.length) return null;
    const { data, error } = await supabase.from('cliente_ppg_leads_sdr').select('modo_recontato')
      .in('remotejid', jids).eq('modo_recontato', true).limit(1);
    if (error || !Array.isArray(data) || !data.length) return null;
    return { ...provedorAnthropicModelo('claude-sonnet-5-5'), origem: 'recontato' } as ProvedorIA;
  } catch { return null; }
}

/**
 * Balde estável 0–99 do lead, para ligar a Luna numa fatia (`luna_percentual`, 26/09/2026).
 * Pelos 8 últimos dígitos: o 9º dígito e o DDI não mudam o balde, então atendimento e follow-up
 * do mesmo lead caem sempre no mesmo lado — e o grupo de controle é recalculável depois, só com
 * o telefone, para comparar Luna × Claude.
 */
export function baldeDoLead(telefone: string): number {
  const d = String(telefone ?? '').replace(/\D/g, '').slice(-8);
  let h = 0x811c9dc5; // FNV-1a 32 bits
  for (const c of d) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

// Uma seleção por chamada, compartilhada por atendimento e follow-up. Nunca comparar
// só o final do telefone na LISTA: outro DDD não pode herdar o piloto do Gustavo.
// Percentual: 0 (padrão) = ninguém além da lista; 10 = ~10% dos leads, sempre os mesmos.
// Piloto do Claude (14/10/2026): telefone em `claude_telefones` sai pelo `claude_modelo_piloto`
// (Haiku 5.5 por padrão) com o MESMO texto e as mesmas ferramentas da Luna. Vem antes da Luna:
// o número de teste pode estar na fatia dela. `select('*')`: config sem as colunas novas não
// pode derrubar a Luna de todos (erro de leitura aqui = ninguém no piloto).
export async function selecionarProvedorDoLead(supabase: any, telefone: string): Promise<ProvedorIA | null> {
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config').select('*').eq('id', 1).maybeSingle();
    if (error || !data) return null;
    const variantes = new Set(phoneVariants(telefone));
    const casa = (lista: unknown) => Array.isArray(lista) && lista.some((t) => variantes.has(String(t).replace(/\D/g, '')));
    if (casa(data.claude_telefones)) {
      const modelo = (MODELOS_CLAUDE_PILOTO as readonly string[]).includes(data.claude_modelo_piloto)
        ? data.claude_modelo_piloto : 'claude-haiku-5-5';
      const esforco = ESFORCOS_CLAUDE.includes(data.claude_esforco) ? data.claude_esforco : 'high';
      return { ...provedorAnthropicModelo(modelo, esforco), origem: 'lista' } as ProvedorIA;
    }
    const naLista = casa(data.luna_telefones);
    // Teste nos dois modelos (11/12/2026): telefone de teste em `luna_forcada_telefones` sai pela Luna mesmo com
    // nota do Claude ou recontato. A nota do lead é recalculada a cada mensagem, então trocar a nota não segura o
    // teste. Exige estar também em `luna_telefones`: lead de verdade nunca entra aqui.
    const lunaForcada = naLista && casa(data.luna_forcada_telefones);
    if (!lunaForcada) {
      // Recontato (não compareceu): sempre Sonnet 5.5, antes da nota e da Luna.
      const doRecontato = await provedorDoRecontato(supabase, telefone);
      if (doRecontato) return doRecontato;
      // Modelo por nota do lead: vem depois do piloto por telefone e antes da Luna.
      const pelaNota = await provedorPelaNota(supabase, telefone, data);
      if (pelaNota) return pelaNota;
    }
    const percentual = Number(data.luna_percentual);
    const noPercentual = !naLista && Number.isInteger(percentual) && percentual > 0 && percentual <= 100
      && String(telefone ?? '').replace(/\D/g, '').length >= 8 && baldeDoLead(telefone) < percentual;
    if (!naLista && !noPercentual) return null;
    let provedor = provedorOpenai();
    if (provedor?.formato !== 'openai') return provedor;
    provedor = { ...provedor, origem: naLista ? 'lista' : 'percentual' };
    if (modeloOpenaiPermitido(data.openai_modelo_piloto)) provedor = { ...provedor, modelo: data.openai_modelo_piloto };
    // Ensaio de modelo (03/11/2026): exige estar também na lista da Luna, nunca só na fatia.
    if (naLista && casa(data.openai_ensaio_telefones) && modeloOpenaiEnsaioPermitido(data.openai_ensaio_modelo)) {
      provedor = { ...provedor, modelo: data.openai_ensaio_modelo };
    } else if ((MODELOS_OPENAI_CONVERSA as readonly string[]).includes(data.openai_modelo_conversa)) {
      // Só o executor principal aplica esta configuração. A base permanece Luna para
      // router, follow-up e checagens; NULL permite voltar sem deploy nem reinício.
      const esforco = (ESFORCOS_OPENAI_CONVERSA as readonly string[]).includes(data.openai_esforco_conversa)
        ? data.openai_esforco_conversa : 'medium';
      provedor = { ...provedor, conversa: { modelo: data.openai_modelo_conversa, esforco } };
    }
    return data.openai_raciocinio_encadeado === true
      ? { ...provedor, raciocinio: true, memoriaRaciocinio: new Map() }
      : provedor;
  } catch { return null; }
}
