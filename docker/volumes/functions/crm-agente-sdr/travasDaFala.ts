// Travas da fala: UMA lista (03/12/2026, fase 3 do plano conjunto).
//
// Antes de a fala sair, o código confere o que ela afirma. Cada conferência estava escrita três vezes
// (index.ts, o motor por passos do n8n, apagado em 03/12/2026, e o simulador), e as cópias já tinham se
// afastado. Agora a ordem, a condição, o texto da correção e o evento de cada trava moram aqui; o motor e
// o simulador só perguntam `conferirFala` e obedecem ao veredito. Trava nova entra NESTA lista, e em nenhum outro lugar (travasDaFala.test.ts reprova).
//
// Como cada trava funciona:
//  · barrou pela 1ª vez na rodada → a fala volta para a IA refazer (turno interno com a correção);
//  · barrou de novo → `naReincidencia`: 'descarta' (a fala não sai) ou 'passa' (sai como está: melhor que silêncio).
// A `cota` é o que se gasta ao corrigir: duas travas com a mesma cota dividem uma correção por rodada.
//
// A ORDEM da lista é a ordem da conferência e faz parte da regra.
import type { Msg } from './historico.ts';
import type { FusoDoLead } from './fusoDoLead.ts';
import { resumir } from './eventos.ts';
import { conversaTexto, horariosInventados } from './horariosDaConversa.ts';
import { afirmaReuniaoSemCriar, correcaoDaFala, horariosNaoOfertados, valoresInventados } from './travasDeterministicas.ts';
import { conviteSemAbertura, correcaoDaAbertura } from './travaAbertura.ts';
import { agendaSemOferta, correcaoDaAgendaSemOferta, correcaoDaEspera, correcaoDoRebateSemHorario, rebateSemHorario, soEsperaOLead } from './regrasV2.ts';

export type NomeDaTrava = 'horario' | 'valor' | 'reuniao' | 'abertura' | 'espera' | 'sem_horario' | 'agenda_sem_oferta';
export type CotaDaTrava = 'horario' | 'valor' | 'reuniao' | 'abertura' | 'espera' | 'sem_horario';

export type SituacaoDaFala = {
  texto: string;
  messages: Msg[];
  /** Conjunto com ficha (Luna): conferência estrita de horário, valor e reunião. */
  comFicha: boolean;
  /** Regras v2 (`luna-v2`). */
  v2: boolean;
  leadAgendado: boolean;
  /** null = a agenda não pôde ser lida. */
  marcadaNaAgenda: boolean | null;
  agendouNestaRodada: boolean;
  /** Horário da aula da campanha ("19:00"), que não é oferta de reunião. */
  horarioDaAula: string | null;
  /** O fuso que o DDD do lead sugere (fusoDoLead.ts): o horário de lá conta como conhecido. */
  fuso?: FusoDoLead | null;
  /**
   * O leitor do horário oferecido (horarioOferecido.ts, chave `trava_horario_lida`): dos horários suspeitos, quais
   * a fala OFERECE. null = o leitor falhou (vale a conferência de sempre). Ausente = chave desligada.
   */
  lerOferecidos?: (texto: string, suspeitos: string[]) => Promise<string[] | null>;
  /** A trava da abertura da oferta: só a produção informa (o simulador não tem a chave nem o cadastro). */
  abertura?: { cabe: boolean; ligada: () => Promise<boolean>; curso: () => string };
};

type Achado = string[] | true;
type Trava = {
  nome: NomeDaTrava;
  cota: CotaDaTrava;
  naReincidencia: 'descarta' | 'passa';
  barra: (s: SituacaoDaFala) => Achado | null | Promise<Achado | null>;
  correcao: (s: SituacaoDaFala, achado: Achado) => string;
  evento: (s: SituacaoDaFala, achado: Achado, acao: 'reinstruido' | 'descartado') => { tipo: string; dados: Record<string, unknown> };
};

const lista = (a: Achado): string[] => Array.isArray(a) ? a : [];
const eventoDaTrava = (motivo: string) => (s: SituacaoDaFala, _a: Achado, acao: 'reinstruido' | 'descartado') =>
  ({ tipo: 'trava_fala', dados: { motivo, acao, texto: resumir(s.texto, 600) } });
const eventoComValores = (motivo: string) => (s: SituacaoDaFala, a: Achado, acao: 'reinstruido' | 'descartado') =>
  ({ tipo: 'trava_fala', dados: { motivo, acao, valores: lista(a), texto: resumir(s.texto, 600) } });

export const TRAVAS_DA_FALA: readonly Trava[] = [
  {
    // Regra de ouro nº 2 em CÓDIGO (caso Marcello, 23/07/2026): oferta de horário que não apareceu em lugar
    // NENHUM da conversa (consulta_disponibilidade, fala do lead, turnos anteriores) é slot INVENTADO.
    // Com ficha (29/09/2026) a conferência é estrita: só horário das últimas consultas de agenda, do lead ou
    // de agendamento real. 02/12/2026: o horário da AULA não é oferta de reunião (travasDeterministicas.ts).
    nome: 'horario', cota: 'horario', naReincidencia: 'descarta',
    barra: async (s) => {
      const suspeitos = s.comFicha ? horariosNaoOfertados(s.texto, s.messages, { horario: s.horarioDaAula, fuso: s.fuso })
        : horariosInventados(s.texto, conversaTexto(s.messages));
      if (!suspeitos.length) return null;
      // A conferência acima não separa horário oferecido de horário citado ("às 17h não tenho", "até 17h30").
      // Com o leitor, só barra o que a fala oferece (horarioOferecido.ts).
      const lidos = s.lerOferecidos ? await s.lerOferecidos(s.texto, suspeitos) : null;
      const inventados = lidos ?? suspeitos;
      return inventados.length ? inventados : null;
    },
    // A correção é CIRÚRGICA: só o horário está errado, o resto da mensagem não (caso Carolina, 12/08/2026).
    // A lead objetou preço, o modelo respondeu com a quebra certa e fechou com "mais cedo ou mais perto das
    // 19h?"; o 19h caiu aqui, a mensagem inteira foi descartada e a reinstrução só falava de horário: o modelo
    // reescreveu SÓ a logística e a quebra de objeção evaporou. Por isso o texto barrado volta no corpo da
    // correção, com ordem explícita de preservar o conteúdo e trocar SÓ os horários.
    correcao: (s, a) => '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ela oferece horário(s) ' +
      `(${lista(a).join(', ')}) que não vieram de consulta_disponibilidade nesta conversa — é proibido inventar ` +
      // A Luna (com ficha) não tem mais "regras de ouro" no prompt: citar a nº 2 apontaria para o nada.
      (s.comFicha ? 'horário.' : 'horário (Regra de ouro nº 2).') + ' O texto barrado foi:\n' +
      `"""\n${resumir(s.texto, 600)}\n"""\n` +
      'Refaça agora PRESERVANDO todo o conteúdo dele que não é horário — em especial a quebra de objeção, o ' +
      'acolhimento e o argumento que você já tinha construído. A ÚNICA coisa que muda são os horários: rode ' +
      'consulta_disponibilidade e ofereça SÓ o que ela devolver, ou repita a mesma mensagem sem citar horário ' +
      'específico. Não corte a mensagem pra "só perguntar o horário", e não mencione esta correção ao lead.',
    evento: (s, a, acao) => ({ tipo: 'horario_inventado', dados: { horarios: lista(a), acao, texto: resumir(s.texto, 600) } }),
  },
  {
    // 29/09/2026 (travasDeterministicas.ts): as regras de ouro de VALOR e de REUNIÃO saíram do prompt e
    // viraram conferência. Mesmo trato do horário: 1ª vez volta para a IA corrigir; na reincidência não sai.
    nome: 'valor', cota: 'valor', naReincidencia: 'descarta',
    barra: (s) => {
      if (!s.comFicha) return null;
      const valores = valoresInventados(s.texto, s.messages);
      return valores.length ? valores : null;
    },
    correcao: (s, a) => correcaoDaFala('valor', s.texto, lista(a).join(', ')),
    evento: eventoComValores('valor'),
  },
  {
    nome: 'reuniao', cota: 'reuniao', naReincidencia: 'descarta',
    barra: (s) => s.comFicha && afirmaReuniaoSemCriar(s.texto, s.messages, s.leadAgendado,
      { marcadaNaAgenda: s.marcadaNaAgenda, agendouNestaRodada: s.agendouNestaRodada }) ? true : null,
    correcao: (s) => correcaoDaFala('reuniao', s.texto, ''),
    evento: eventoComValores('reuniao'),
  },
  {
    // Convite sem a abertura da oferta (travaAbertura.ts, 16/10/2026, caso Antônio): volta UMA vez para a IA
    // refazer começando pela abertura. Na reincidência a fala sai como está (melhor que silêncio).
    nome: 'abertura', cota: 'abertura', naReincidencia: 'passa',
    barra: async (s) => s.comFicha && s.abertura?.cabe === true && !s.leadAgendado
      && conviteSemAbertura(s.texto, s.messages) && await s.abertura.ligada() ? true : null,
    correcao: (s) => correcaoDaAbertura(s.texto, s.abertura?.curso() ?? ''),
    evento: eventoDaTrava('abertura'),
  },
  {
    // Regras v2: fala que só espera o lead volta 1x (regrasV2.ts, soEsperaOLead).
    nome: 'espera', cota: 'espera', naReincidencia: 'passa',
    barra: (s) => s.v2 && !s.leadAgendado && soEsperaOLead(s.texto) ? true : null,
    correcao: (s) => correcaoDaEspera(s.texto),
    evento: eventoDaTrava('espera'),
  },
  {
    // Regras v2: rebateu objeção e não levou horário (regrasV2.ts, rebateSemHorario).
    nome: 'sem_horario', cota: 'sem_horario', naReincidencia: 'passa',
    barra: (s) => s.v2 && !s.leadAgendado && rebateSemHorario(s.texto, s.messages) ? true : null,
    correcao: (s) => correcaoDoRebateSemHorario(s.texto),
    evento: eventoDaTrava('sem_horario'),
  },
  {
    // Regras v2 (02/12/2026): APROVADO + agenda devolveu horário nesta rodada + fala sem horário volta 1x
    // (regrasV2.ts, agendaSemOferta). Mesma cota do rebate: uma correção de horário por rodada.
    nome: 'agenda_sem_oferta', cota: 'sem_horario', naReincidencia: 'passa',
    barra: (s) => s.v2 && !s.leadAgendado && !s.marcadaNaAgenda && !s.agendouNestaRodada
      && agendaSemOferta(s.texto, s.messages) ? true : null,
    correcao: (s) => correcaoDaAgendaSemOferta(s.texto),
    evento: eventoDaTrava('agenda_sem_oferta'),
  },
];

/** As travas das regras v2: as únicas que o simulador roda hoje (as de horário, valor e reunião dependem
 *  da agenda real e do lead, que a simulação sintética não tem). */
export const TRAVAS_SO_DA_V2: readonly NomeDaTrava[] = ['espera', 'sem_horario', 'agenda_sem_oferta'];

export type VereditoDaFala =
  | { acao: 'passa' }
  | {
    acao: 'reinstruir' | 'descartar';
    trava: NomeDaTrava;
    cota: CotaDaTrava;
    /** Só em 'reinstruir': o turno interno que volta para a IA. */
    correcao: string;
    evento: { tipo: string; dados: Record<string, unknown> };
  };

/**
 * Confere a fala contra a lista, na ordem. `cotasGastas` = o que já foi corrigido nesta rodada.
 * `apenas` restringe a conferência a algumas travas (simulador).
 */
export async function conferirFala(
  s: SituacaoDaFala, cotasGastas: ReadonlySet<string>, apenas?: readonly NomeDaTrava[],
): Promise<VereditoDaFala> {
  for (const trava of TRAVAS_DA_FALA) {
    if (apenas && !apenas.includes(trava.nome)) continue;
    const gasta = cotasGastas.has(trava.cota);
    if (gasta && trava.naReincidencia === 'passa') continue;
    const achado = await trava.barra(s);
    if (!achado) continue;
    const base = { trava: trava.nome, cota: trava.cota };
    return gasta
      ? { acao: 'descartar', ...base, correcao: '', evento: trava.evento(s, achado, 'descartado') }
      : { acao: 'reinstruir', ...base, correcao: trava.correcao(s, achado), evento: trava.evento(s, achado, 'reinstruido') };
  }
  return { acao: 'passa' };
}
