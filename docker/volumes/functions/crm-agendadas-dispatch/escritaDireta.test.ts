import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Fila do WhatsApp — o que uma PESSOA pode gravar direto (migration …_crm_fila_escrita_direta,
 * 28/11/2026). A regra mora no banco; estes testes seguram o contrato que o despachante e a
 * tela "Agendar mensagem" pressupõem. O comportamento foi ensaiado no banco, como a pessoa
 * (papel authenticated + JWT), antes de aplicar: ver docs/SECURITY.md.
 */
const pasta = join(process.cwd(), "supabase", "migrations");
const sql = readFileSync(join(pasta, readdirSync(pasta).find((m) => m.endsWith("_crm_fila_escrita_direta.sql"))!), "utf8");
const funcao = sql.slice(sql.indexOf("create or replace function public.crm_fila_escrita_direta()"), sql.indexOf("revoke execute on function public.crm_fila_escrita_direta()"));
const tela = readFileSync(join(process.cwd(), "src", "components", "crm-comercial", "hooks", "useCrmMensagensAgendadas.ts"), "utf8");

describe("fila do WhatsApp: escrita direta de pessoa", () => {
  it("só age quando quem escreve é a própria pessoa — e por isso NÃO é security definer", () => {
    expect(funcao).toContain("if current_user not in ('authenticated', 'anon') then");
    expect(funcao).not.toMatch(/security\s+definer/i);
    expect(funcao).toContain("set search_path to ''");
  });

  it("o que a pessoa agenda não carrega campo do motor, arquivo nem linha de outra pessoa", () => {
    for (const campo of ["automacao_id", "execucao_id", "acao_ordem", "contexto_campanha", "anexo_url", "filename", "mime_type", "wa_conexao_id", "wa_message_id"]) {
      expect(funcao).toContain(`new.${campo} := null;`);
    }
    expect(funcao).toContain("new.criado_por := auth.uid();");
    expect(funcao).toContain("new.status := 'agendado';");
    // arquivo no cabeçalho do template sai: o envio usa a mídia fixa do modelo
    expect(funcao).toContain(`@.type == "document"`);
    expect(funcao).toContain("'$.**.link'");
  });

  it("pela tela só existe texto ou template, e só cancelar o que ainda não saiu", () => {
    expect(funcao).toContain("if old.status = 'agendado' and new.status = 'cancelado' then");
    expect(funcao).toContain("new := old;");
    expect(funcao).toMatch(/raise exception 'Pela tela, a mensagem agendada só pode ser cancelada antes de sair\.' using errcode = '42501';/);
    expect(funcao).toMatch(/raise exception 'Mensagem agendada pela tela só pode ser texto ou template\.'/);
    // nunca o código que faz o PostgREST repetir a transação
    expect(sql).not.toMatch(/errcode\s*=\s*'40(001|P01)'/);
  });

  it("a tela só faz o que a regra deixa: agenda texto/template e cancela", () => {
    expect(tela).toContain('.update({ status: "cancelado" })');
    expect(tela).toContain('.eq("status", "agendado")');
    const inserido = tela.slice(tela.indexOf(".insert({"), tela.indexOf(".select(\"id\")"));
    for (const proibido of ["contexto_campanha", "anexo_url", "automacao_id", "execucao_id", "wa_conexao_id"]) {
      expect(inserido).not.toContain(proibido);
    }
  });

  it("roda antes dos outros gatilhos da fila (a ordem é a do nome)", () => {
    expect(sql).toContain("create trigger trg_crm_a_fila_escrita_direta");
    expect(sql).toContain("before insert or update on public.crm_mensagens_agendadas");
    for (const outro of ["trg_crm_cadencia_email_fila", "trg_crm_cobranca_fila_quitada", "trg_crm_fila_bloqueia_disparo", "trg_crm_v2_msg_chave_dedup"]) {
      expect("trg_crm_a_fila_escrita_direta" < outro).toBe(true);
    }
  });

  it("o visitante sem login perde os grants que sobravam", () => {
    for (const tabela of ["crm_v2_automacoes", "crm_v2_automacao_acoes", "crm_v2_automacao_execucoes", "crm_whatsapp_template_media"]) {
      expect(sql).toContain(`revoke all on table public.${tabela} from anon;`);
    }
    expect(sql).toContain("revoke execute on function public.crm_lead_responsavel_nome(uuid, uuid) from anon, public;");
  });
});
