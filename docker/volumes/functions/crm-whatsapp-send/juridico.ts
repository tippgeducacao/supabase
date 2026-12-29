type BancoJuridico = {
  rpc(nome: string, parametros: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

export const MOTIVO_JURIDICO = "Aluno em processo jurídico: não recebe mensagem automática.";

// ⚖️ 29/12/2026: aluno marcado como Jurídico (Gerenciar Vendas › Alunos ou a fila da cobrança) não
// recebe NENHUMA mensagem automática. Decisão do Rafael: "Todas". A fila já barra no banco
// (crm_automacao_bloqueio_envio e o gatilho de crm_mensagens_agendadas); esta é a trava do que sai
// direto por aqui sem passar por ela (lembrete, pendência de TCC, resposta automática...).
// Fala de gente (enviadoPorId: atendente logado ou mensagem que alguém agendou) e reação passam.
// Erro na consulta NÃO segura o envio: uma falha aqui não pode calar todo o WhatsApp automático da
// escola, e o grosso continua barrado no banco.
export async function bloqueioJuridico(
  admin: BancoJuridico,
  envio: { enviadoPorId: string | null; tipo: unknown; telefone: unknown },
): Promise<string | null> {
  const telefone = typeof envio.telefone === "string" ? envio.telefone.trim() : "";
  if (envio.enviadoPorId || envio.tipo === "reaction" || !telefone) return null;
  try {
    const { data, error } = await admin.rpc("crm_juridico_por_telefone", { p_telefone: telefone });
    if (error) {
      console.error("[crm-whatsapp-send] jurídico: a consulta falhou, o envio segue:", error);
      return null;
    }
    return data === true ? MOTIVO_JURIDICO : null;
  } catch (e) {
    console.error("[crm-whatsapp-send] jurídico: a consulta falhou, o envio segue:", e);
    return null;
  }
}
