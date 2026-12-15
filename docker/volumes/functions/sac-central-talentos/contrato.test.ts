import { describe, it, expect, vi } from "vitest";
import { cabecalhosAssinados, gerarSegredo } from "../_shared/sacTalentosAssinatura.ts";
import { entregar, receber } from "./contrato.ts";

const segredo=gerarSegredo();
const conversa=crypto.randomUUID();
const agora=new Date().toISOString();
const dados={conversa_id:conversa,mensagem:{id:crypto.randomUUID(),autoria:"pessoa",corpo:"Olá",criada_em:agora}};
const base={id:"evt_teste",tipo:"mensagem.criada",ocorrido_em:agora,sequencia:1,versao:1,dados};
const aplicar=vi.fn(async()=>({ok:true,resultado:"aplicado"}));
async function pedido(ev:unknown=base, chave=segredo, quando=Date.now(),extra=""){
  const corpo=JSON.stringify(ev);
  const headers=await cabecalhosAssinados(chave,base.id,corpo,quando);
  return new Request("http://localhost/",{method:"POST",headers,body:corpo+extra});
}
describe("Central de Talentos",()=>{
  it("recusa assinatura errada, corpo modificado, relógio antigo e configuração ausente antes do banco",async()=>{
    aplicar.mockClear();
    const invalido=await pedido(base,gerarSegredo());
    for(const req of [invalido,await pedido(base,segredo,Date.now()-360000),await pedido(base,segredo,Date.now()," ")])
      expect((await receber(req,[segredo],aplicar)).status).toBe(401);
    expect((await receber(await pedido(),[],aplicar)).status).toBe(503);
    expect(aplicar).not.toHaveBeenCalled();
  });
  it("só aceita mensagens da pessoa na entrada incremental",async()=>{
    aplicar.mockClear();
    const ev={...base,dados:{...dados,mensagem:{...dados.mensagem,autoria:"equipe"}}};
    expect((await receber(await pedido(ev),[segredo],aplicar)).status).toBe(400);
    expect(aplicar).not.toHaveBeenCalled();
    expect((await receber(await pedido(),[segredo],aplicar)).status).toBe(200);
    expect(aplicar).toHaveBeenCalledWith(base);
  });
  it("aceita exclusão sem id do SAC, transferência e encerramento do painel",async()=>{
    for(const [tipo,d] of [
      ["atendimento.removido",{motivo:"conta_excluida"}],
      ["atendimento.transferido",{para:"painel",atribuicao:2}],
      ["atendimento.encerrado",{origem:"painel"}],
    ] as const){
      const ev={...base,tipo,dados:{conversa_id:conversa,...d}};
      const r=await receber(await pedido(ev),[segredo],async()=>({http:410,ok:false,codigo:"conversa_removida"}));
      expect(r.status).toBe(410);
    }
  });
  it("recusa id divergente e ignora tipos de versões compatíveis que ainda não conhece",async()=>{
    aplicar.mockClear();
    expect((await receber(await pedido({...base,id:"outra"}),[segredo],aplicar)).status).toBe(400);
    const r=await receber(await pedido({...base,tipo:"futuro"}),[segredo],aplicar);
    expect((await r.json()).resultado).toBe("ignorado");
    expect(aplicar).not.toHaveBeenCalled();
  });
  it("não interpreta erro de proxy como exclusão, preserva os bytes na saída",async()=>{
    const item={evento:"ev",reserva:"r",corpo:'{ "teste": "Olá" }'};
    const r=await entregar(item,[segredo],async(url,init)=>{
      expect(url).toBe("https://wplmkzdtzpryumzebawu.supabase.co/functions/v1/sac-eventos");
      expect(init?.body).toEqual(item.corpo);
      return Response.json({},{status:410});
    });
    expect(r.p_http).toBe(0);
  });
});
