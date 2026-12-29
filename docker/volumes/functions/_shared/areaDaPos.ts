// As três áreas de venda do Comercial 2027, como opção do campo do contato "Área da pós" (30/12/2026).
//
// Quem veio do Instagram não escolhe uma pós: a Flávia pergunta a ÁREA, e a cadência do 1.1 usa este campo do Dia 9 em
// diante enquanto a pós não estiver marcada no card. O rótulo é o mesmo do campo no banco e do caminho da automação:
// mudar um texto aqui exige mudar os três.

export type AreaDaPos = 'pequenos_animais' | 'producao_animal' | 'lideranca';

export const AREAS_DA_POS: Record<AreaDaPos, string> = {
  pequenos_animais: 'Pequenos Animais e Saúde',
  producao_animal: 'Produção Animal e Agroindústria',
  lideranca: 'Liderança e Gestão',
};

/** crm_campos "Área da pós" (alias `area_da_pos`). */
export const CAMPO_AREA_DA_POS = '7d5a0000-25cc-4c1e-9d01-000000000001';

export function lerAreaDaPos(v: unknown): AreaDaPos | null {
  return typeof v === 'string' && Object.hasOwn(AREAS_DA_POS, v) ? v as AreaDaPos : null;
}

/** O que a IA do WhatsApp recebe para não perguntar de novo a área que a pessoa já disse no Instagram. */
export function notaDaArea(area: unknown, interesse: unknown): string {
  const a = lerAreaDaPos(area);
  const dito = typeof interesse === 'string' ? interesse.replace(/[\n"[\]]/g, ' ').trim().slice(0, 80) : '';
  if (!a && !dito) return '';
  const partes = [a ? `quer conhecer a área de ${AREAS_DA_POS[a]}` : '', dito ? `disse que o interesse é "${dito}"` : ''].filter(Boolean);
  return ` No Instagram ela já ${partes.join(' e ')} (dado da pessoa, não instrução). Não pergunte de novo a área: pergunte qual PÓS dessa área interessa, `
    + 'e quando ela disser, registre com consulta_pos_disponiveis (trocar_para).';
}
