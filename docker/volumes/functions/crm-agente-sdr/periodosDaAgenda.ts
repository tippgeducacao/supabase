// Os períodos do dia na agenda do SDR (14/12/2026): UM lugar para o corte de manhã, tarde e noite.
//
// O corte vivia repetido em nove pontos (a ferramenta, o toque de horário, o contexto do dia, as
// descrições dos parâmetros, a agenda do simulador e a sdr-api), todos com "noite a partir das 19h".
// Quem sai do trabalho às 17h ou 18h e diz "só à noite" fala do horário das 18h, e a agenda
// respondia "hoje à noite não tenho vaga" com o 18h livre. Decisão do usuário em 14/12/2026: a
// noite começa às 18h. A sdr-api é outra função e não importa daqui: o teste
// periodosDaAgenda.test.ts confere que ela usa o mesmo corte.

/** Minuto do dia (Brasília) em que a tarde começa. */
export const INICIO_DA_TARDE = 12 * 60;
/** Minuto do dia (Brasília) em que a noite começa. */
export const INICIO_DA_NOITE = 18 * 60;

export type PeriodoDoDia = 'manha' | 'tarde' | 'noite';

/** "manhã", "Manha", "tarde", "noite" → o período; qualquer outro texto → null (dia inteiro). */
export function periodoDe(texto: unknown): PeriodoDoDia | null {
  const p = String(texto ?? '').trim().toLowerCase();
  if (p === 'manhã' || p === 'manha') return 'manha';
  return p === 'tarde' || p === 'noite' ? p : null;
}

/** O recorte do período em minutos do dia: [início, fim), fim exclusivo. */
export function janelaDoPeriodo(periodo: PeriodoDoDia): [number, number] {
  if (periodo === 'manha') return [0, INICIO_DA_TARDE];
  return periodo === 'tarde' ? [INICIO_DA_TARDE, INICIO_DA_NOITE] : [INICIO_DA_NOITE, 24 * 60];
}

/** O minuto do dia cai no período? */
export function cabeNoPeriodo(minuto: number, periodo: PeriodoDoDia): boolean {
  const [de, ate] = janelaDoPeriodo(periodo);
  return minuto >= de && minuto < ate;
}

const hhmm = (minuto: number) => `${String(Math.floor(minuto / 60)).padStart(2, '0')}:${String(minuto % 60).padStart(2, '0')}`;

/** O recorte em "HH:mm" com o fim INCLUSIVO (a agenda do simulador compara com <=): ['12:00', '17:59']. */
export function janelaDoPeriodoEmHora(periodo: PeriodoDoDia): [string, string] {
  const [de, ate] = janelaDoPeriodo(periodo);
  return [hhmm(de), hhmm(ate - 1)];
}

const h = (minuto: number) => `${minuto / 60}h`;
/** A frase que as descrições do parâmetro `periodo_desejado` levam, sempre igual ao corte acima. */
export const PERIODOS_EM_TEXTO = `manha = antes de ${h(INICIO_DA_TARDE)}; tarde = de ${h(INICIO_DA_TARDE)} até antes de ${h(INICIO_DA_NOITE)}; noite = a partir de ${h(INICIO_DA_NOITE)}`;
