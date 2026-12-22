// A profissão do contato que já existia (22/12/2026, decisão do Gustavo: vale a do cadastro mais recente).
//
// Até aqui o cadastro novo só preenchia a profissão vazia. Quem era estudante e voltou formado seguia estudante para o
// CRM e para a IA: em 15 dias, 21 de 236 cadastros da Escola ficaram com a profissão antiga, 4 deles de gente que
// marcou "Médico Veterinário" agora. No teste, o formulário dizia "Engenheiro de Alimentos" e a IA perguntou de
// Medicina Veterinária.

// Resposta que não diz profissão nenhuma não apaga a que já está guardada.
const SEM_RESPOSTA = /^(?:n[ãa]o informad[oa]|outr[oa]s?|n\/?a|-+)$/i;
const igual = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0;

/** A profissão a gravar no contato que já existia, ou null quando nada muda. */
export function profissaoDepoisDoCadastro(guardada: string | null | undefined, recebida: string | null | undefined): string | null {
  const antes = guardada?.trim() ?? "";
  const agora = recebida?.trim() ?? "";
  if (!agora || igual(antes, agora)) return null;
  return antes && SEM_RESPOSTA.test(agora) ? null : agora;
}
