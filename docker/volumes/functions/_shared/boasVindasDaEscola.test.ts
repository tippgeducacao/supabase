import { describe, expect, it } from 'vitest';
import { conversaDaEscolaAberta, ehBoasVindasDaEscola, ehOutroNumero, MODELO_DO_LINK, ultimaBoasVindas } from './boasVindasDaEscola';

type Linha = Record<string, any>;
/** Banco falso que aplica os filtros: consulta errada não acha a linha certa. */
const banco = (linhas: Linha[], erro: string | null = null) => ({ from: (tabela: string) => {
  expect(tabela).toBe('crm_whatsapp_messages');
  let r = [...linhas];
  const q: any = {};
  const filtra = (f: (l: Linha) => boolean) => { r = r.filter(f); return q; };
  q.select = () => q;
  q.eq = (c: string, v: unknown) => filtra((l) => l[c] === v);
  q.neq = (c: string, v: unknown) => filtra((l) => l[c] !== v);
  q.in = (c: string, v: unknown[]) => filtra((l) => v.includes(l[c]));
  q.gte = (c: string, v: string) => filtra((l) => Date.parse(l[c]) >= Date.parse(v));
  q.or = (regra: string) => filtra((l) => regra.split(',').some((parte) => {
    const [coluna, op, valor] = parte.split('.');
    return op === 'eq' ? l[coluna] === valor : String(l[coluna] ?? '').startsWith(valor.replace(/\*$/, ''));
  }));
  q.order = (c: string, o: { ascending: boolean }) => { r.sort((a, b) => (Date.parse(a[c]) - Date.parse(b[c])) * (o.ascending ? 1 : -1)); return q; };
  q.limit = async (n: number) => erro ? { data: null, error: { message: erro } } : { data: r.filter((_l, i) => i < n), error: null };
  return q;
} });

const FLAVIA = 'conta-da-flavia';
const agora = Date.parse('2026-12-24T13:00:00Z');
const horasAtras = (h: number) => new Date(agora - h * 3_600_000).toISOString();
const boasVindas = (h: number, extra: Linha = {}): Linha => ({ wa_message_id: `m${h}`, telefone: '5546999990000', direcao: 'outbound', tipo: 'template',
  status_entrega: 'delivered', template_name: MODELO_DO_LINK, wa_account_id: FLAVIA, created_at: horasAtras(h), ...extra });
const dele = (h: number, conta = FLAVIA): Linha => ({ id: `in${h}`, telefone: '5546999990000', direcao: 'inbound', tipo: 'text', status_entrega: null, wa_account_id: conta, created_at: horasAtras(h) });
const FONE = '5546999990000';

describe('a última boas-vindas da Escola', () => {
  it('é a mais recente que não falhou, a do link ou as antigas por curso; outro modelo não conta', async () => {
    const b = banco([boasVindas(30), boasVindas(5, { template_name: 'escola_boas_vindas_sa_v1' }), boasVindas(2, { status_entrega: 'failed' }), boasVindas(1, { template_name: 'avi_t01_vend_txt_v1' })]);
    expect(await ultimaBoasVindas(b, FONE)).toEqual({ id: 'm5', nome: 'escola_boas_vindas_sa_v1', em: horasAtras(5), conta: FLAVIA });
  });
  it('acha o número com e sem o nono dígito, e devolve null para quem nunca recebeu', async () => {
    expect((await ultimaBoasVindas(banco([boasVindas(1, { telefone: '554699990000' })]), FONE))?.id).toBe('m1');
    expect(await ultimaBoasVindas(banco([]), FONE)).toBeNull();
  });
  it('só os modelos da Escola são boas-vindas dela', () => {
    expect([MODELO_DO_LINK, 'escola_boas_vindas_sa_v1'].every(ehBoasVindasDaEscola)).toBe(true);
    expect(['', 'escola_prorrogacao', 'avi_t01_vend_txt_v1'].some(ehBoasVindasDaEscola)).toBe(false);
  });
});

describe('a conversa da Escola está aberta?', () => {
  it('sim nas 24 horas depois da boas-vindas, mesmo sem ele ter escrito', async () => {
    expect(await conversaDaEscolaAberta(banco([boasVindas(23)]), FONE, agora)).toBe(true);
  });
  it('passadas as 24 horas, só se ele escreveu no último dia, naquele número', async () => {
    expect(await conversaDaEscolaAberta(banco([boasVindas(60), dele(3)]), FONE, agora)).toBe(true);
    expect(await conversaDaEscolaAberta(banco([boasVindas(60), dele(30)]), FONE, agora)).toBe(false);
    expect(await conversaDaEscolaAberta(banco([boasVindas(60), dele(3, 'conta-da-ana')]), FONE, agora)).toBe(false);
  });
  it('quem nunca recebeu a boas-vindas não tem conversa; leitura com erro é erro, e quem chama decide', async () => {
    expect(await conversaDaEscolaAberta(banco([dele(1)]), FONE, agora)).toBe(false);
    await expect(conversaDaEscolaAberta(banco([], 'fora do ar'), FONE, agora)).rejects.toThrow('fora do ar');
  });
});

it('outro número: só quando os dois números são conhecidos e diferentes', () => {
  const b = { id: 'm', nome: MODELO_DO_LINK, em: horasAtras(1), conta: FLAVIA };
  expect(ehOutroNumero(b, 'conta-da-ana')).toBe(true);
  expect([ehOutroNumero(b, FLAVIA), ehOutroNumero(b, null), ehOutroNumero({ ...b, conta: null }, 'x'), ehOutroNumero(null, 'x')]).toEqual([false, false, false, false]);
});
