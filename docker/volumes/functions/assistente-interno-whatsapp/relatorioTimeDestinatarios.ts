// Quem recebe o Relatório do time no privado. Duas fontes, juntas por telefone (canon):
//   1. donos do assistente com recebe_relatorio_time (assistente_donos);
//   2. quem SÓ recebe (assistente_relatorio_time_destinatarios): gestor que precisa do relatório
//      mas não é dono. Não entra em assistente_donos de propósito: estar lá libera a conversa com
//      o robô dos diretores e é lido por funções do banco (arquivos do Gestor, painéis).
// Função pura: o banco fica no relatorioTimeTick.ts.

export interface Destinatario { canon: string; nome: string | null; profile_id: string | null }

/** Junta as duas listas sem repetir telefone; o dono vem primeiro e ganha em caso de repetição. */
export function juntarDestinatarios(donos: Destinatario[], soRecebem: Destinatario[]): Destinatario[] {
  const vistos = new Set<string>();
  const saida: Destinatario[] = [];
  for (const d of [...donos, ...soRecebem]) {
    if (!d?.canon || vistos.has(d.canon)) continue;
    vistos.add(d.canon);
    saida.push(d);
  }
  return saida;
}
