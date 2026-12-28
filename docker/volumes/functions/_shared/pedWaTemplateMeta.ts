// Montagem do payload de um template do pedagógico para a Graph API da Meta.
//
// Extraído de `submit-meta-template` quando a troca de número (10/09/2026) passou a exigir
// a MESMA montagem em dois lugares: submeter um template avulso e recriar a régua inteira
// numa WABA nova (`ped-wa-migrar-numero`). Duas cópias divergiriam no primeiro ajuste de
// sample — e sample errado é rejeição da Meta, não erro de build.


export const META_API = "https://graph.facebook.com/v21.0";

export const SAMPLES: Record<string, string> = {
  nome_professor: "João Silva",
  instituicao: "PPGVET Educação",
  pos_graduacao: "Avicultura Industrial",
  aula_titulo: "Manejo Sanitário",
  data: "15 de junho de 2026",
  horario: "19h às 22h",
  data_amanha: "16 de junho de 2026",
  data_conclusao: "15 de junho de 2026",
  data_aula: "15 de junho de 2026",
  valor: "1.500,00",
  // Lista enviada como string única (newlines preservados — Meta aceita \n no sample de BODY)
  lista_aulas: "• 15 de junho de 2026 — Pós em Reprodução Bovina\n• 22 de junho de 2026 — Pós em Bovinos de Leite\n• 06 de julho de 2026 — Pós em Bovinos de Leite",
  // Campos do CADASTRO do professor (variaveis_mapping "professor.*" — ver
  // _shared/pedProfessorCampos.ts): exemplo realista pro revisor da Meta.
  "professor.nome": "João",
  "professor.nome_completo": "João Silva",
  "professor.cargo_atual": "Professor",
  "professor.cpf": "123.456.789-00",
  "professor.contato_whatsapp": "(11) 99999-9999",
  "professor.email": "professor@ppgvet.com",
  "professor.forma_pagamento": "PIX",
  // "nota fiscal" no envio real (documentoPagamentoTexto; "RPA" só para professor
  // RPA) — o sample tem que dizer o mesmo, senão o revisor da Meta vê o nome do campo cru.
  "professor.documento_pagamento": "nota fiscal",
  "professor.chave_pix": "professor@ppgvet.com",
  "professor.valor_hora_aula_online": "200,00",
  "professor.valor_hora_aula_presencial": "250,00",
  "professor.especialidades": "Reprodução, Nutrição",
  "professor.pasta_link": "https://drive.google.com/drive/folders/exemplo",
  // Podcast (pod-convite-dispatch resolve por heurística de nome)
  nome_convidado: "João Silva",
  nome_podcast: "PPGVET Cast",
  link_youtube: "https://youtube.com/watch?v=exemplo",
  // `podcast_convite` mapeia o {{3}} como `youtube_url` (não `link_youtube`): sem esta
  // chave o exemplo — e o {{3}} do envio de TESTE da troca de número — ia com o nome
  // cru da variável. O envio da régua não passa por aqui.
  youtube_url: "https://youtube.com/watch?v=exemplo",
  // Podcast — gravação agendada (lembretes do convidado e do host, agradecimentos, link
  // da agenda). Nenhum motor preenche estas: no SAC do CRM quem envia digita. Estão aqui
  // porque o revisor da Meta só vê o EXEMPLO — link e usuário com nome cru são pedido de
  // rejeição — e porque a troca de número reenvia estes mesmos exemplos ao recriar os
  // modelos na WABA nova (e os usa como valores no envio de teste).
  plataforma_gravacao: "Zencastr",
  horario_gravacao: "14h",
  host_episodio: "Maria Souza",
  nome_host: "Maria Souza",
  convidado_episodio: "João Silva",
  telefone_convidado: "(11) 99999-9999",
  link_acesso: "https://zencastr.com/ppgvet/gravacao-exemplo",
  link_agenda: "https://calendly.com/ppgvet-podcast/gravacao",
  link_briefing: "https://docs.google.com/document/d/exemplo",
  login_acesso: "podcast@ppgvet.com",
  modulo: "Módulo 01",
  data_gravacao: "15 de junho de 2026",
  link_sala_aula: "https://meet.google.com/abc-defg-hij",
  // Pagamento dos hosts (pagamento_nf_host, 22/10/2026): valor do mês e a quantidade COM a
  // palavra ("1 episódio", "3 episódios"), como o modelo pede.
  valor_pagamento: "540,00",
  quantidade_episodios: "3 episódios",
  // Gravação EAD (modelos gravacao_ead_*_v1, 28/12/2026), no formato que o envio real monta
  // (ped_gravacao_ctx: ped_gv_quando_extenso, ped_data_extenso_pt, ped_fmt_brl). Sem estas
  // chaves o exemplo ia com o nome cru da variável ("quando", "link_transcricao"...).
  quando: "segunda-feira, 1 de fevereiro de 2027, às 14h",
  local: "on-line, pelo Google Meet: https://meet.google.com/abc-defg-hij",
  data_slides: "quarta-feira, 27 de janeiro de 2027",
  horario_hoje: "14h",
  roteiro_resumo: "3 aulas, 6 partes, cerca de 2h30 de aula",
  link_transcricao: "https://docs.google.com/document/d/exemplo",
  prazo_entregas: "sexta-feira, 12 de fevereiro de 2027",
  valor_combinado: "R$ 1.500,00",
};

export const SAMPLES_URL: Record<string, string> = {
  "pos_graduacao.link_sala_meet_slug": "abc-defg-hij",
};

function fillUrlExample(url: string, urlVarsMapping: any): string | null {
  if (!url || !/\{\{\d+\}\}/.test(url)) return null;
  return url.replace(/\{\{(\d+)\}\}/g, (_m, n) => {
    const key = String(n);
    const varName = urlVarsMapping && typeof urlVarsMapping === 'object' && !Array.isArray(urlVarsMapping)
      ? String(urlVarsMapping[key] ?? '')
      : '';
    return SAMPLES_URL[varName] ?? SAMPLES[varName] ?? varName ?? `valor${key}`;
  });
}

function buildBodySamples(variaveis_mapping: any): string[] | null {
  if (!variaveis_mapping || typeof variaveis_mapping !== 'object' || Array.isArray(variaveis_mapping)) {
    return null;
  }

  const numericKeys = Object.keys(variaveis_mapping)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

  if (numericKeys.length === 0) return null;

  const samples = numericKeys.map((key) => {
    const varName = String(variaveis_mapping[key] ?? '');
    return SAMPLES[varName] ?? varName ?? `Valor ${key}`;
  });

  return samples;
}

export function buildComponents(t: any) {
  const components: any[] = [];

  if (t.header_tipo && t.header_tipo !== 'none') {
    const tipo = String(t.header_tipo).toUpperCase();
    if (tipo === 'TEXT') {
      components.push({ type: 'HEADER', format: 'TEXT', text: t.header_exemplo_url || '' });
    } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tipo)) {
      const comp: any = { type: 'HEADER', format: tipo };
      if (t.header_exemplo_url) {
        comp.example = { header_handle: [t.header_exemplo_url] };
      }
      components.push(comp);
    }
  }

  if (t.corpo) {
    const body: any = { type: 'BODY', text: t.corpo };
    const samples = buildBodySamples(t.variaveis_mapping);
    if (samples && samples.length > 0) {
      body.example = { body_text: [samples] };
    }
    components.push(body);
  }

  if (t.rodape) {
    components.push({ type: 'FOOTER', text: t.rodape });
  }

  if (Array.isArray(t.botoes) && t.botoes.length > 0) {
    const buttons = t.botoes.map((b: any) => {
      // Texto do botão: o editor salva quick-reply como { label, action };
      // CTA pode vir como { text/texto, url } ou { ..., phone_number }.
      const text = b.text ?? b.texto ?? b.label ?? b.titulo ?? '';
      const url = b.url ?? b.link;
      const phone = b.phone_number ?? b.telefone;
      // Tipo explícito (type/tipo) tem prioridade; senão infere pelo conteúdo
      // (URL/telefone) e, no caso padrão {label, action}, cai em QUICK_REPLY.
      let type = String(b.type ?? b.tipo ?? '').toUpperCase();
      if (!type) {
        if (url) type = 'URL';
        else if (phone) type = 'PHONE_NUMBER';
        else type = 'QUICK_REPLY';
      }
      const out: any = { type, text };
      if (type === 'URL' && url) {
        out.url = url;
        const filled = fillUrlExample(url, b.url_vars_mapping ?? b.variaveis_mapping);
        if (filled) out.example = [filled];
      }
      if (type === 'PHONE_NUMBER' && phone) {
        out.phone_number = phone;
      }
      return out;
    });
    components.push({ type: 'BUTTONS', buttons });
  }

  return components;
}
