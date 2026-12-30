/**
 * O período da comparação "↑↓ contra o anterior" (decisão do usuário, 18/11/2026). Dono único: GA4, CRM e os painéis do
 * Portal Marketing (docs/Padrão de Painéis.md) usam as mesmas datas.
 * - Mês inteiro (1 ao último dia) → o mês inteiro antes (outubro → setembro).
 * - Começa no dia 1 sem fechar o mês (Este mês) → os mesmos dias do mês anterior (1–17/11 → 1–17/10; o dia que o mês
 *   anterior não tem para no último dia dele).
 * - O resto (7 dias, calendário) → o mesmo número de dias, logo antes.
 */
export function periodoAnterior(p: { inicio: string; fim: string }): { inicio: string; fim: string } {
  const dia = 864e5;
  const ini = new Date(`${p.inicio}T00:00:00Z`), fim = new Date(`${p.fim}T00:00:00Z`);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const mesmoMes = ini.getUTCFullYear() === fim.getUTCFullYear() && ini.getUTCMonth() === fim.getUTCMonth();
  if (ini.getUTCDate() === 1 && mesmoMes) {
    const ano = ini.getUTCFullYear(), mes = ini.getUTCMonth() - 1;
    const fimDoMes = fim.getUTCDate() === ultimoDia(ini.getUTCFullYear(), ini.getUTCMonth());
    const ate = fimDoMes ? ultimoDia(ano, mes) : Math.min(fim.getUTCDate(), ultimoDia(ano, mes));
    return { inicio: ymd(new Date(Date.UTC(ano, mes, 1))), fim: ymd(new Date(Date.UTC(ano, mes, ate))) };
  }
  return { inicio: ymd(new Date(ini.getTime() - (fim.getTime() - ini.getTime()) - dia)), fim: ymd(new Date(ini.getTime() - dia)) };
}
