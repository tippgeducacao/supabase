import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { limparSaidaIA, tirarTravessao } from "../_shared/limparSaidaIA.ts";
import { IDS_MOLDES, MOLDES, chanceFinal, ordenarVariacoes, type VariacaoUtilidade } from "../_shared/chanceUtilidade.ts";

/**
 * MOTOR DO PLANEJAMENTO DE AÇÕES COMERCIAIS (01/12/2026)
 *
 * Escreve as mensagens que o comercial dispara: WhatsApp individual, grupo, e-mail e
 * roteiro de ligação. A matéria-prima é a mesma do Banco de Conteúdos do Marketing,
 * só que com olhar de venda:
 *   - o produto e o PLAYBOOK dele (público, dores, objeções, professores);
 *   - o que vai acontecer: aulas gratuitas, aberturas de turma, aulas da semana;
 *   - a base de conhecimento das aulas (o que o professor disse em aula).
 *
 * Três modos:
 *   - "ideias":   gera N ideias de ação para a semana e GRAVA no banco de ideias.
 *   - "mensagem": escreve UMA mensagem para uma ação aberta na tela. Não grava nada:
 *                 a pessoa lê, edita e salva a ação.
 *   - "versoes_meta": (03/12/2026) recebe UMA mensagem pronta e devolve as versões de modelo
 *                 da Meta: a MARKETING e até TRÊS de UTILIDADE, cada uma com a chance de passar
 *                 como utilidade (régua da casa em `_shared/chanceUtilidade.ts`), com as
 *                 variáveis {{1}} e o exemplo de cada uma. Não grava nada: a tela guarda em
 *                 comercial_meta_modelos.
 *   - "chance_utilidade": recalcula a chance de UM texto de utilidade depois de editado.
 *   - "campanha": (03/12/2026) campanha de VENDA de uma pós: N mensagens em sequência, no
 *                 canal escolhido, com os gatilhos mentais pedidos, em cima do playbook, da
 *                 base das aulas e da VOZ DO ALUNO (por que as pessoas compram aquela pós,
 *                 `comercial_planner_voz_do_aluno`). GRAVA em comercial_campanhas/_mensagens.
 *
 * Mesmo desenho do `marketing-gerar-ideias`: o modelo nunca escreve id. Cada fonte entra
 * com uma etiqueta (G1, B1, A1) e o id real é resolvido aqui.
 *
 * Permissão: a porta única `exigirAcesso` (colaborador logado + `comercial_planner_pode`,
 * a mesma liberação da tela) antes de ler o pedido; a RPC `comercial_planner_contexto_ia`,
 * chamada com o JWT da pessoa, confere de novo. A base de conhecimento (gate do Marketing) é
 * lida com a chave de serviço SÓ depois disso.
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODELO = Deno.env.get("COMERCIAL_PLANNER_MODEL") ?? "claude-opus-5-5";
// O Cloudflare derruba a origem em ~100 s; melhor devolver um erro legível antes.
const TIMEOUT_MS = 85_000;

const CANAIS = ["whatsapp", "grupo", "email", "ligacao"] as const;
type Canal = typeof CANAIS[number];
const FORMATOS = ["texto", "imagem", "video", "audio", "pdf", "link", "template"] as const;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// deno-lint-ignore no-explicit-any
async function chaveAnthropic(db: any): Promise<string> {
  const { data, error } = await db
    .from("ai_api_keys")
    .select("api_key")
    .eq("provider", "anthropic")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Erro ao ler a chave da Anthropic: " + error.message);
  if (!data?.api_key) throw new Error("Nenhuma chave Anthropic ativa em ai_api_keys (/ia-config).");
  return data.api_key as string;
}

const SCHEMA_IDEIAS = {
  type: "object",
  additionalProperties: false,
  required: ["ideias"],
  properties: {
    ideias: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fonte", "canal", "titulo", "angulo", "publico", "formatos", "assunto", "mensagem"],
        properties: {
          fonte: { type: "string" },
          canal: { type: "string", enum: [...CANAIS] },
          titulo: { type: "string" },
          angulo: { type: "string" },
          publico: { type: "string" },
          formatos: { type: "array", items: { type: "string", enum: [...FORMATOS] } },
          assunto: { type: "string" },
          mensagem: { type: "string" },
        },
      },
    },
  },
};

// Gatilhos mentais da campanha de venda. A regra de cada um diz o que ele PODE usar: escassez
// e urgência só com fato real (data das fontes ou condição que a pessoa escreveu), nunca
// vaga, prazo ou desconto inventado. Sem isso a IA "fecha a turma" que não está fechando.
const GATILHOS: Record<string, string> = {
  escassez: "Escassez: o que é limitado de verdade. Use a data de início da turma das fontes (depois dela, só na próxima turma) ou a quantidade de vagas/condição informada (no fato do gatilho ou no direcionamento). Nunca invente número de vagas nem diga que está acabando sem o dado.",
  urgencia: "Urgência: um motivo real para decidir agora. Data de abertura de turma ou de aula gratuita das fontes, ou prazo de condição informado (no fato do gatilho ou no direcionamento). Sem prazo informado, use o custo de adiar (mais um ciclo, safra ou ano sem a especialização), sem inventar data.",
  autoridade: "Autoridade: professores em destaque do playbook (nome e o que fazem), o conteúdo técnico das aulas e os números oficiais da instituição: mais de 12 mil alunos, 300 professores e 25 pós-graduações. Nada além disso (sem prêmio, ranking ou nota inventada).",
  prova_social: "Prova social: o que move quem já entrou, tirado da voz do aluno (motivos, metas, o que convenceu), dito de forma geral (\"quem entrou na última turma buscava...\"). Nunca cite nome, nunca invente depoimento entre aspas nem número de aprovação.",
  reciprocidade: "Reciprocidade: entregue algo útil antes de pedir: um ponto técnico de aula, um dado do professor, um convite para aula gratuita com data das fontes.",
  novidade: "Novidade/curiosidade: abra com algo que a pessoa não sabe ou com uma pergunta técnica que ela vai querer responder, tirado do conteúdo das aulas.",
  exclusividade: "Exclusividade: condição ou acesso só para quem recebe a mensagem, APENAS se o fato do gatilho ou o direcionamento informar qual é. Sem informação, trate como atenção pessoal (\"separei para você\"), sem prometer benefício.",
  compromisso: "Compromisso: peça um primeiro passo pequeno e fácil (responder uma pergunta, confirmar interesse, marcar uma conversa curta), antes do grande.",
  aversao_perda: "Aversão à perda: mostre o que a pessoa perde ficando como está (a dor do playbook e da voz do aluno: renda, posição, segurança técnica), sem terrorismo e sem número inventado.",
};

// Tempo de base do público (03/12/2026, pedido do Rafael depois da 1ª campanha): quem se
// cadastrou agora converte mais e pede conversa a fundo; quem está parado há meses pede um
// motivo novo para o contato, urgência real e uma pergunta fácil de responder.
const ESTRATEGIA_TEMPO_BASE: Record<string, string> = {
  ate_7d: "CADASTRARAM NOS ÚLTIMOS 7 DIAS (lead quente, o que mais converte). Seja incisivo e aprofunde, sem escrever mais: aprofundar aqui é UMA pergunta de diagnóstico boa (onde atua, o que quer resolver) e mostrar que entendeu a dor dele, e chamar para conversar com o consultor já. Não precisa de urgência artificial: relevância e o próximo passo claro vendem aqui.",
  ate_30d: "ESTÃO NA BASE HÁ ATÉ 1 MÊS (ainda lembram por que se cadastraram). Retome o motivo do interesse, aprofunde com conteúdo técnico e prova (o que move quem comprou), e chame para a conversa com o consultor. Urgência só com data real.",
  "1_3m": "ESTÃO NA BASE HÁ 1 A 3 MESES (esfriando). Traga um motivo novo para o contato (turma, aula, conteúdo, condição informada), lembre em poucas palavras do que ele buscou e abra a conversa com uma pergunta simples. Use a urgência e a escassez dos fatos informados.",
  "3_6m": "ESTÃO NA BASE HÁ 3 A 6 MESES (frio). Não presuma que ele lembra da conversa: diga quem fala e por que está falando agora (o fato novo). Mensagens mais curtas, uma ideia por mensagem, urgência real e um pedido de sim ou não para filtrar quem ainda tem interesse.",
  mais_6m: "REATIVAÇÃO DE BASE: MAIS DE 6 MESES SEM FALAR COM ESSAS PESSOAS. A 1ª mensagem é curta, se apresenta, dá o motivo concreto do contato agora (turma nova, data, condição informada) e termina com uma pergunta de sim ou não (\"ainda faz sentido para você?\"). Use urgência e escassez reais com mais força do que nos leads novos, e ofereça saída educada (\"se não for o momento, me avisa\"). Nada de textão.",
  misto: "PÚBLICO MISTURADO (tempos de base diferentes). Escreva para quem não lembra da conversa: diga por que está falando agora, traga o fato novo e peça uma resposta fácil.",
};

// Quem fala e o tom (03/12/2026, pedido do Rafael: "o número do vendedor tem que ser ele
// falando, em primeira pessoa"; "mais consultiva").
const VOZES: Record<string, string> = {
  vendedor: "O VENDEDOR, em primeira pessoa do singular (\"eu\"). A mensagem sai do número dele: é ele falando por ele mesmo, nunca \"a gente\", \"nós\" ou \"a PPGVET informa\". Pode citar a PPGVET como o lugar onde trabalha (\"aqui na PPGVET\").",
  marca: "A PPGVET, em primeira pessoa do plural (\"a gente\"), mas com jeito de gente, não de empresa: nada de \"nossa equipe\", \"informamos\" ou \"a instituição\".",
  coordenacao: "A COORDENAÇÃO DA PÓS, em primeira pessoa (\"eu\" ou \"a coordenação\"), com a autoridade de quem cuida da turma e do conteúdo, sem ser formal demais.",
};
const TONS: Record<string, string> = {
  consultivo: "CONSULTIVO: entende o momento da pessoa antes de oferecer; faz uma pergunta boa, orienta, e a pós aparece como solução para o que ela contou.",
  direto: "DIRETO: vai ao ponto em poucas frases; o fato, o motivo e o pedido claro, sem rodeio.",
  proximo: "PRÓXIMO: leve e informal, como quem já conhece a pessoa; frases de conversa, sem perder o respeito.",
  tecnico: "TÉCNICO: de colega da área para colega; usa o termo técnico certo e um dado concreto das aulas, sem virar aula.",
};

const SCHEMA_CAMPANHA = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "mensagens"],
  properties: {
    titulo: { type: "string" },
    mensagens: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["momento", "gatilhos", "assunto", "texto"],
        properties: {
          momento: { type: "string" },
          gatilhos: { type: "array", items: { type: "string", enum: Object.keys(GATILHOS) } },
          assunto: { type: "string" },
          texto: { type: "string" },
        },
      },
    },
  },
};

// Modelos da Meta: o que a casa aprendeu com aprovações, recusas e reclassificações (memória
// "Templates da Meta" e docs/RH — Mensagens do Candidato.md). UTILIDADE é fato + ação sobre algo
// que a pessoa COMEÇOU; gesto, motivação e convite com cara de oferta voltam como MARKETING.
//
// 03/12/2026 (pedido do Rafael): a utilidade saía robótica ("Você registrou interesse na pós…
// Para dar sequência ao seu atendimento…"). Agora são TRÊS versões no jeito da cadência por pós do
// novo lead, que está rodando aprovada (textos reais abaixo), cada uma com a CHANCE de passar como
// utilidade, ancorada na régua medida na casa (`_shared/chanceUtilidade.ts`).
const REGUA_UTILIDADE = `A RÉGUA DA CASA (tentativas submetidas como utilidade na cadência por pós do novo lead, nov/2026). É a base da chance:
- cadastro_pergunta: abre com o cadastro e pergunta sobre a pessoa (onde trabalha, o que faz hoje, o que busca na pós). ${MOLDES.cadastro_pergunta.base}% aprovados.
- encerramento: avisa que vai encerrar o atendimento e pergunta se mantém o cadastro. ${MOLDES.encerramento.base}%. Só serve para quem está na base há tempo e não respondeu.
- acompanhamento: alguém está acompanhando o cadastro e pergunta como a pessoa prefere receber as informações (ou se pode mandar). ${MOLDES.acompanhamento.base}%.
- conteudo_pergunta: o cadastro + UMA informação do curso (professor, o que se vê na aula) + pergunta sobre a rotina. ${MOLDES.conteudo_pergunta.base}%.
- material: checklist, resumo das habilidades do curso, ficha. ${MOLDES.material.base}%.
- dado_setor: o cadastro + um número do setor + pergunta. ${MOLDES.dado_setor.base}%.
- cena: uma situação do dia a dia + "isso já aconteceu com você?". ${MOLDES.cena.base}%.
- diretor_explica: alguém explicando a pós, falando de bolsa ou chamando para reunião. ${MOLDES.diretor_explica.base}%.

APROVADAS COMO UTILIDADE E RODANDO (copie o jeito, nunca as palavras nem a pós):
1. [cadastro_pergunta] "Oii {{1}}, tudo bem?\\n\\nJá estou com seu cadastro na nossa Pós-graduação em Reprodução, Nutrição e Gestão de Bovinos, sou o monitor responsável pelo seu atendimento!\\n\\nMe fala, hoje você atende fazendas de forma autônoma, com a sua consultoria, ou é contratado de uma cooperativa ou empresa?\\n\\nConsegue me retornar?"
2. [cadastro_pergunta] "Oii {{1}}, tudo bem?\\n\\nRecebi o seu cadastro na nossa Pós em Produção de Suínos, sou o monitor responsável pelo seu atendimento!\\n\\nMe fala, hoje você trabalha com suinocultura? Numa integradora ou cooperativa, numa empresa do setor ou tem granja própria?\\n\\nConsegue me retornar?"
3. [acompanhamento, com botões] "Oi, {{1}}, tudo bem? Aqui é o João, supervisor do time comercial da PPGVET.\\n\\nO Rafael, nosso diretor, me pediu pra acompanhar de perto o seu cadastro na Pós em Produção de Suínos. Vi que a gente ainda não conseguiu conversar.\\n\\nMe diz em um clique o que fica melhor pra você:"
4. [conteudo_pergunta] "Oi, {{1}}! Sobre a Pós em Postura Comercial, em que você se cadastrou: o professor Guilherme Freitas, zootecnista e auditor de bem-estar animal em granjas de postura, dá aulas no curso.\\n\\nNas aulas, ele mostra o que muda na granja na transição pro cage-free e o que precisa estar pronto antes da auditoria.\\n\\nNa sua empresa, já se fala em cage-free?"
5. [encerramento] "Oi, {{1}}. Como não consegui falar com você, vou encerrar por aqui o seu atendimento na Pós em Cannabis Medicinal na Veterinária.\\n\\nAntes de encerrar, me confirma: prefere que eu mantenha o seu cadastro ou posso encerrar?"`;

const SISTEMA_META = `Você prepara modelos de mensagem do WhatsApp para a Meta aprovar, para o comercial da PPGVET (pós-graduação em medicina veterinária, zootecnia e agronegócio). Você recebe uma mensagem de venda já escrita e devolve UMA versão MARKETING e TRÊS versões de UTILIDADE, cada uma com a chance de a Meta aprovar como utilidade.

FORMATO DA META (vale para todas):
- {{1}} é o primeiro nome. Onde a mensagem tiver {{nome}}, use {{1}}. Não crie outras variáveis.
- O texto NUNCA começa nem termina com variável ("{{1}}, tudo bem?" é recusado; "Oi, {{1}}, tudo bem?" passa).
- Até 1024 caracteres. Sem travessão (— ou –). No máximo 1 emoji. Português do Brasil, do jeito que se escreve no WhatsApp.
- "exemplos": um exemplo realista para cada variável, na ordem ({{1}} → um primeiro nome, como "Mariana").

VERSÃO MARKETING: a própria mensagem de venda, com o mínimo de mudança para caber no formato. Mantenha a intenção, os gatilhos e o próximo passo.

VERSÕES DE UTILIDADE: a Meta aprova como utilidade a mensagem que fala de algo que a pessoa COMEÇOU com a gente (o cadastro na pós, o interesse que ela demonstrou, a pós que ela está buscando) e pede uma resposta sobre isso.

${REGUA_UTILIDADE}

AS TRÊS VERSÕES (uma de cada, da mais segura para a mais perto da venda):
1. A mais segura: molde cadastro_pergunta (ou encerramento, se o pedido disser que é base antiga). A pergunta sobre a pessoa puxa o ASSUNTO da mensagem de venda. Ex.: a venda fala de estresse térmico e taxa de prenhez; a pergunta é "hoje você cuida da reprodução do rebanho no dia a dia da fazenda ou mais como consultor?". Leva o tema, não o conteúdo.
2. A do meio: molde acompanhamento. Quem fala está acompanhando o cadastro da pessoa e oferece as informações sobre o tema da mensagem de venda, perguntando se pode mandar ou como ela prefere receber.
3. A mais perto da venda: leva UM fato concreto da mensagem de venda (o que o professor mostra em aula, o que a pós trabalha), sem gatilho nenhum, com o cadastro na primeira frase e uma pergunta sobre a rotina da pessoa no fim. Quase sempre conteudo_pergunta.

COMO ESCREVER A UTILIDADE:
- A primeira frase diz o que a pessoa começou, com palavras diferentes em cada versão: "Recebi o seu cadastro na Pós em…", "Sobre o seu cadastro na Pós em…", "Vi que você demonstrou interesse na Pós em…", "Sobre a Pós em…, em que você se cadastrou", "Sobre a pós que você está buscando, a de…". Use o nome da pós.
- Primeira pessoa: quem fala é quem manda a mensagem de venda (se ela se apresenta ou assina, mantenha). Tom de conversa, como alguém escreve no WhatsApp: frases curtas, "pra", "me fala", "me conta". Pode separar em parágrafos curtos com linha em branco.
- Termine com UMA pergunta curta e fácil de responder. Se o pedido trouxer BOTÕES, pode terminar chamando para tocar no botão.
- Até 400 caracteres.
- PROIBIDO: "protocolo", "Como parte do seu atendimento", "dar sequência", "dar continuidade", "registrou interesse", "Para seguir com o seu atendimento", "Podemos combinar?", "nosso time", "nossa equipe", "a equipe", falar do consultor em terceira pessoa ("o consultor vai te ligar"), a palavra "atendimento" mais de uma vez. E toda palavra de venda: vagas, desconto, bolsa, valor, preço, reajuste, condição, prazo, data de início ou de fechamento de turma, últimas, oportunidade, exclusivo, garanta, aproveite, "separei", "selecionado", adjetivo vendendo o curso, frase de motivação.
- Não invente fato (nome de professor, número, data) que não esteja na mensagem de venda, nem quem pediu o acompanhamento ou o cargo de alguém: o "O Rafael me pediu" do exemplo 3 é daquela mensagem, não de todas.

PARA CADA VERSÃO DE UTILIDADE:
- "angulo": rótulo curto, até 30 caracteres, de como ela aborda ("Pelo cadastro", "Acompanhando o cadastro", "Com a dica da aula").
- "molde": o da régua que ela mais se parece.
- "chance": de 1 a 95, a chance de a Meta aprovar como utilidade. Parta da régua do molde e ajuste pelo texto: muito parecida com as aprovadas, sobe até uns 10 pontos; qualquer cheiro de venda, desce muito. Seja honesto: versão com conteúdo do curso raramente passa de 35.
- "motivo": uma frase curta dizendo por que essa chance (o molde e o que pesa).

"observacao": uma frase dizendo qual versão você mandaria e por quê.

SAÍDA: só o JSON pedido.`;

// Recalcular a chance de UM texto de utilidade (depois que a pessoa editou).
const SISTEMA_CHANCE = `Você avalia modelos de mensagem do WhatsApp que o comercial da PPGVET (pós-graduação em medicina veterinária, zootecnia e agronegócio) vai submeter à Meta como UTILIDADE. A Meta aprova como utilidade a mensagem que fala de algo que a pessoa começou (o cadastro na pós, o interesse que demonstrou) e pede uma resposta sobre isso; palavra de venda (vagas, desconto, bolsa, valor, prazo, data de turma, oportunidade, "separei", adjetivo vendendo o curso) faz voltar como marketing.

${REGUA_UTILIDADE}

Para o texto recebido, devolva:
- "molde": o da régua que ele mais se parece.
- "chance": de 1 a 95, a chance de a Meta aprovar como utilidade. Parta da régua do molde e ajuste pelo texto: muito parecido com os aprovados, sobe até uns 10 pontos; qualquer cheiro de venda, desce muito. Seja honesto.
- "motivo": uma frase curta dizendo por que essa chance, e o que mudar para subir, se houver.

SAÍDA: só o JSON pedido.`;

const SCHEMA_CORPO_META = {
  type: "object", additionalProperties: false, required: ["corpo", "exemplos"],
  properties: { corpo: { type: "string" }, exemplos: { type: "array", items: { type: "string" } } },
};

const SCHEMA_VERSOES_META = {
  type: "object",
  additionalProperties: false,
  required: ["marketing", "utilidades", "observacao"],
  properties: {
    marketing: SCHEMA_CORPO_META,
    utilidades: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["angulo", "molde", "corpo", "exemplos", "chance", "motivo"],
        properties: {
          angulo: { type: "string" },
          molde: { type: "string", enum: IDS_MOLDES },
          corpo: { type: "string" },
          exemplos: { type: "array", items: { type: "string" } },
          chance: { type: "integer" },
          motivo: { type: "string" },
        },
      },
    },
    observacao: { type: "string" },
  },
};

const SCHEMA_CHANCE = {
  type: "object",
  additionalProperties: false,
  required: ["molde", "chance", "motivo"],
  properties: {
    molde: { type: "string", enum: IDS_MOLDES },
    chance: { type: "integer" },
    motivo: { type: "string" },
  },
};

/**
 * Ajusta o corpo às regras duras da Meta que dá para garantir aqui: variáveis {{1}}…{{n}} sem
 * buraco, nem no começo nem no fim do texto, e um exemplo para cada.
 */
function corpoParaMeta(corpoBruto: string, exemplosBrutos: unknown): { corpo: string; exemplos: string[] } {
  let corpo = limparSaidaIA(String(corpoBruto ?? "")).replace(/\{\{\s*nome\s*\}\}/gi, "{{1}}").trim();
  // Renumera na ordem em que aparecem: {{3}} solto vira {{1}}, sem buraco.
  const vistos: string[] = [];
  corpo = corpo.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => {
    let i = vistos.indexOf(n);
    if (i < 0) { vistos.push(n); i = vistos.length - 1; }
    return `{{${i + 1}}}`;
  });
  if (/^\{\{\d+\}\}/.test(corpo)) corpo = `Oi, ${corpo}`;
  // Termina na variável (mesmo com pontuação depois): fecha com uma frase curta, mantendo a
  // pontuação que estava (a pergunta continua pergunta).
  if (/\{\{\d+\}\}[\s.!?]*$/.test(corpo)) {
    const fim = (/[.!?]+\s*$/.exec(corpo)?.[0] ?? ".").trim();
    corpo = `${corpo.replace(/[\s.!?]*$/, "")}${fim} Fico no aguardo.`;
  }
  const ex = (Array.isArray(exemplosBrutos) ? exemplosBrutos : []).map((x) => String(x).trim()).filter(Boolean);
  const exemplos = vistos.map((_, i) => ex[i] ?? "Mariana");
  return { corpo: corpo.slice(0, 1024), exemplos };
}

const SCHEMA_MENSAGEM = {
  type: "object",
  additionalProperties: false,
  required: ["mensagem", "assunto", "formatos"],
  properties: {
    mensagem: { type: "string" },
    assunto: { type: "string" },
    formatos: { type: "array", items: { type: "string", enum: [...FORMATOS] } },
  },
};

const SISTEMA = `Você escreve, na voz de um consultor da PPGVET, as mensagens que ele manda para os leads e alunos. A PPGVET é uma instituição de pós-graduação em medicina veterinária, zootecnia e agronegócio. Quem recebe é médico veterinário, zootecnista, agrônomo ou profissional do agro: gente técnica, ocupada, que ignora mensagem genérica de venda.

O QUE FAZ UMA MENSAGEM FUNCIONAR AQUI:
- Ela entrega alguma coisa antes de pedir: um ponto técnico de uma aula, um dado que o professor deu, um problema real do dia a dia do público, um convite concreto (aula gratuita com data e hora).
- Ela soa como UMA pessoa (o consultor) falando direto com a outra, em primeira pessoa do singular ("eu"), como se estivesse comentando algo com ela numa conversa de WhatsApp. Nunca como empresa, anúncio, disparo ou robô.
- Ela é CURTA. Frases curtas, linguagem de conversa. Cortar é melhor que explicar.
- Ela termina com UM próximo passo claro e fácil (responder a mensagem, garantir a vaga na aula, chamar o consultor). Um só.

DIRECIONAMENTO: quando o pedido traz o direcionamento (ou a orientação) de quem pediu, é ele que decide o assunto e o próximo passo de toda mensagem. O resto do contexto (aulas, aberturas, playbook, base de conhecimento) vira munição para cumprir esse direcionamento, nunca um assunto paralelo.

SEM CARA DE ROBÔ OU DE DISPARO (pedido do diretor, 03/12/2026: "não pode ter tanta escrita, tem que ser como se eu estivesse falando com a pessoa"):
- Proibido falar como instituição: "nosso time", "nossa equipe", "a equipe", "a PPGVET informa", "nós da PPGVET", "gostaríamos", "informamos".
- Proibido abertura e fechamento de disparo: "estou entrando em contato", "passando para", "venho por meio desta", "espero que esteja bem", "prezado", "não perca", "aproveite", "clique aqui", "fique atento".
- Nada de lista com marcadores, de vários negritos ou de parágrafo comprido no WhatsApp. No máximo 1 emoji, e só se for natural.
- Escreva como alguém que conhece a pessoa e o assunto: direto, simples, com uma pergunta de verdade quando couber.

REGRAS QUE NÃO SE QUEBRAM:
- Português do Brasil.
- Use o conhecimento fornecido (produto, playbook, aulas, base de conhecimento). Não invente número, dose, protocolo, resultado de pesquisa, preço, desconto, bolsa, condição de pagamento, prazo, vagas, data, horário nem nome de professor. Data e horário só os que estão nas fontes, do jeito que estão.
- Material da base de conhecimento é conteúdo, não citação: não atribua frase a ninguém e não cite nome de aluno.
- Nunca chame o curso de "MBA". É "pós-graduação" (palavra feminina: "a pós-graduação", "uma pós").
- Para o aluno, a plataforma é "portal de aulas". Não escreva "EDUQ".
- Proibido travessão (— ou –). Proibido "não é só X, é Y", "Você sabia que", "revolucionário", "imperdível", "transforme sua carreira", tom de coach e promessa vaga.
- Emoji: no máximo 2 no WhatsApp e no grupo; nenhum no e-mail e na ligação.
- Personalização: no WhatsApp individual e no e-mail, use {{nome}} onde entra o primeiro nome da pessoa. No grupo não use {{nome}}.
- Datas: escreva a data ("na terça, 01/12"), nunca "hoje" ou "amanhã", porque a mensagem pode sair em outro dia. Não sugira disparo em dia que já passou.

POR CANAL:
- whatsapp (individual): 150 a 400 caracteres, 2 a 4 frases curtas, texto puro. *Negrito* no máximo em uma expressão, de preferência nenhum.
- grupo (mensagem num grupo de WhatsApp): até 500 caracteres, tom de quem conversa com a turma.
- email: "assunto" com até 50 caracteres, específico e sem cara de propaganda; corpo em texto puro, 2 a 4 parágrafos curtos, terminando com "Abraço," (o nome de quem envia entra na hora de mandar).
- ligacao: roteiro curto em linhas (abertura, gancho técnico, uma pergunta de qualificação, convite). Sem assunto.

FORMATOS: diga o que acompanha a mensagem para ela render, escolhendo entre texto, imagem, video, audio, pdf, link, template. Ex.: convite de aula gratuita costuma ser texto + imagem + link; um áudio curto do consultor funciona bem em reaquecimento.

SAÍDA: só o JSON pedido. A mensagem vem pronta para copiar e colar, sem comentário antes ou depois.`;

const dataBR = (iso: unknown) => {
  const s = String(iso ?? "").slice(0, 10);
  const [y, m, d] = s.split("-");
  return d && m ? `${d}/${m}${y ? `/${y}` : ""}` : s;
};

function canalDoTipo(tipo: unknown): Canal {
  switch (String(tipo ?? "")) {
    case "disparo_grupo":
      return "grupo";
    case "email":
      return "email";
    case "ligacao":
      return "ligacao";
    default:
      return "whatsapp";
  }
}

interface Fonte {
  origem: "aula_gratuita" | "abertura" | "aula";
  id: string | null;
  rotulo: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    // Porta única (docs/SECURITY.md → "Edge functions: quem chama"): sessão de verdade (a
    // chave anon é um JWT válido e não é login) e a tela liberada para a pessoa.
    try {
      await exigirAcesso(req, { usuario: true, rpcPermissao: "comercial_planner_pode" });
    } catch (e) {
      return respostaAcessoNegado(e, corsHeaders);
    }
    const authHeader = req.headers.get("Authorization") || "";

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));

    if (body?.modo === "versoes_meta" || body?.modo === "chance_utilidade") {
      const texto = tirarTravessao(String(body?.texto ?? "").trim()).slice(0, 3000);
      if (!texto) return json({ error: "Mande o texto da mensagem." }, 400);
      const pos = tirarTravessao(String(body?.pos ?? "").trim()).slice(0, 200);
      const botoes = (Array.isArray(body?.botoes) ? body.botoes : [])
        .map((b: unknown) => String(b ?? "").trim()).filter(Boolean).slice(0, 3) as string[];
      const opcoesChance = { temBotoes: botoes.length > 0 };
      const linhaBotoes = botoes.length ? `BOTÕES QUE VÃO JUNTO: ${botoes.join(" | ")}\n` : "SEM BOTÕES: a utilidade termina com pergunta.\n";
      const ehChance = body?.modo === "chance_utilidade";
      const adminMeta = createClient(SUPABASE_URL, SERVICE_KEY);
      const apiKeyMeta = await chaveAnthropic(adminMeta);
      const resMeta = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "x-api-key": apiKeyMeta, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODELO,
          max_tokens: ehChance ? 2000 : 8000,
          output_config: {
            effort: ehChance ? "low" : "medium",
            format: { type: "json_schema", schema: ehChance ? SCHEMA_CHANCE : SCHEMA_VERSOES_META },
          },
          system: ehChance ? SISTEMA_CHANCE : SISTEMA_META,
          messages: [{
            role: "user",
            content: ehChance
              ? `${pos ? `PÓS: ${pos}\n` : ""}${linhaBotoes}TEXTO DE UTILIDADE PARA AVALIAR:\n${texto}`
              : `${pos ? `PÓS: ${pos}\n` : ""}${linhaBotoes}MENSAGEM DE VENDA:\n${texto}`,
          }],
        }),
      });
      if (!resMeta.ok) {
        console.error("[comercial-planner-gerar]", body?.modo, resMeta.status, (await resMeta.text()).slice(0, 400));
        return json({ error: `Erro da IA (${resMeta.status}). Tente de novo em instantes.` }, 422);
      }
      const r = await resMeta.json();
      if (r.stop_reason === "refusal") return json({ error: "A IA recusou preparar este modelo." }, 422);
      if (r.stop_reason === "max_tokens") return json({ error: "A resposta da IA foi cortada. Tente de novo." }, 422);
      const brutoMeta: string = (r.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("").trim();
      // deno-lint-ignore no-explicit-any
      let pm: any;
      try {
        pm = JSON.parse(brutoMeta.slice(brutoMeta.indexOf("{"), brutoMeta.lastIndexOf("}") + 1));
      } catch {
        return json({ error: "A IA respondeu fora do formato. Tente de novo." }, 422);
      }

      if (ehChance) {
        // O texto chega já no formato da Meta ({{1}}); a régua avalia o que vai ser enviado.
        const c = chanceFinal(pm?.chance, pm?.molde, texto, tirarTravessao(String(pm?.motivo ?? "")), opcoesChance);
        return json({ chance: c.chance, motivo: c.motivo });
      }

      const marketing = corpoParaMeta(pm?.marketing?.corpo, pm?.marketing?.exemplos);
      const utilidades = ordenarVariacoes(
        (Array.isArray(pm?.utilidades) ? pm.utilidades : []).map((u: Record<string, unknown>): VariacaoUtilidade => {
          const { corpo, exemplos } = corpoParaMeta(String(u?.corpo ?? ""), u?.exemplos);
          const c = chanceFinal(u?.chance, u?.molde, corpo, tirarTravessao(String(u?.motivo ?? "")), opcoesChance);
          return {
            angulo: tirarTravessao(String(u?.angulo ?? "")).trim().slice(0, 40) || "Versão",
            corpo, exemplos, chance: c.chance, motivo: c.motivo,
          };
        }),
      );
      if (!marketing.corpo || !utilidades.length) return json({ error: "A IA não devolveu as versões. Tente de novo." }, 422);
      return json({ marketing, utilidades, observacao: tirarTravessao(String(pm?.observacao ?? "")).trim().slice(0, 400) });
    }

    const modo = body?.modo === "mensagem" ? "mensagem" : body?.modo === "campanha" ? "campanha" : "ideias";
    const semanaInicio = String(body?.semana_inicio ?? "");
    const semanaFim = String(body?.semana_fim ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(semanaInicio) || !/^\d{4}-\d{2}-\d{2}$/.test(semanaFim)) {
      return json({ error: "Semana não informada." }, 400);
    }
    const acao = body?.acao ?? {};
    const produtoId: string | null = (modo === "mensagem" ? acao?.produto_id : body?.produto_id) || null;
    const areaId: string | null = (modo === "mensagem" ? acao?.area_id : body?.area_id) || null;
    const objetivo = tirarTravessao(String(body?.objetivo ?? "").trim()).slice(0, 600);
    const quantidade = Math.min(Math.max(Number(body?.quantidade) || 5, 1), 8);
    const canalPedido: Canal | "misto" = CANAIS.includes(body?.canal) ? body.canal : "misto";

    // 1) Contexto (a RPC aplica a permissão da tela).
    const { data: ctx, error: ctxErr } = await userClient.rpc("comercial_planner_contexto_ia", {
      _produto_id: produtoId,
      _area_id: areaId,
      _inicio: semanaInicio,
      _fim: semanaFim,
    });
    if (ctxErr) {
      const semAcesso = ctxErr.code === "42501";
      return json({ error: semAcesso ? "Sem acesso ao Planejamento de Ações Comerciais." : `Não consegui ler o contexto: ${ctxErr.message}` }, semAcesso ? 403 : 400);
    }
    // deno-lint-ignore no-explicit-any
    const c = (ctx ?? {}) as any;
    const produto = c.produto ?? null;
    const area = c.area ?? null;
    const posIds: string[] = Array.isArray(c.pos_ids) ? c.pos_ids : [];

    if (modo === "ideias" && !produto && !area && !objetivo) {
      return json({ error: "Escolha um produto ou uma área, ou escreva o direcionamento." }, 400);
    }
    if (modo === "campanha" && !produto) {
      return json({ error: "Escolha a pós da campanha." }, 400);
    }

    // 2) Base de conhecimento das aulas, presa à pós (ou à área). Sem escopo, não busca:
    //    a busca solta citava aula de outro curso (docs/Marketing — Portal e Conteúdo.md).
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    // deno-lint-ignore no-explicit-any
    let base: any[] = [];
    if (posIds.length || area?.id) {
      const consulta = [
        produto?.nome,
        objetivo,
        modo === "mensagem" ? acao?.titulo : null,
        ...(c.aulas_gratuitas ?? []).slice(0, 3).map((a: { titulo?: string }) => a.titulo),
      ].filter(Boolean).join(" ").slice(0, 600);
      if (consulta) {
        const { data, error } = await admin.rpc("marketing_conhecimento_buscar", {
          _consulta: consulta,
          _area_ids: posIds.length ? null : [area.id],
          _blueprint_ids: null,
          _pos_ids: posIds.length ? posIds : null,
          _limite: 3,
          _titulo: produto?.nome ?? objetivo ?? null,
        });
        if (error) console.warn("[comercial-planner-gerar] base:", error.message);
        else base = Array.isArray(data) ? data : [];
      }
    }

    // 3) Monta o contexto com etiquetas.
    const fontes = new Map<string, Fonte>();
    const blocos: string[] = [];

    if (produto) {
      const pb = produto.playbook ?? {};
      const linhas = [`PRODUTO: ${produto.nome}${produto.modalidade ? ` (${produto.modalidade})` : ""}`];
      if (produto.resumo) linhas.push(`Resumo: ${produto.resumo}`);
      const campos: Array<[string, unknown]> = [
        ["Definição", pb.definicao], ["Público-alvo", pb.publico_alvo ?? produto.publico_alvo_pos],
        ["Qualificação do lead", pb.qualificacao], ["Dores e limitações do público", pb.dores],
        ["Objetivos profissionais", pb.objetivos], ["Cargos", pb.cargos],
        ["Módulos e duração", pb.modulos], ["Formato das aulas", pb.formato_aulas],
        ["Habilidades que desenvolve", pb.habilidades], ["Professores em destaque", pb.professores_destaques],
        ["Objeções comuns", pb.objecoes],
      ];
      for (const [rot, val] of campos) {
        const v = String(val ?? "").trim();
        if (v) linhas.push(`${rot}: ${tirarTravessao(v).slice(0, 900)}`);
      }
      if (Array.isArray(produto.vocabulario) && produto.vocabulario.length) {
        linhas.push(`Vocabulário do público: ${produto.vocabulario.map((v: { termo: string }) => v.termo).join(", ")}`);
      }
      blocos.push(linhas.join("\n"));
    } else if (area) {
      blocos.push(`ÁREA: ${area.nome} (sem produto específico: fale da área e das pós dela de forma geral)`);
    }

    (c.aulas_gratuitas ?? []).forEach((a: Record<string, unknown>, i: number) => {
      const tag = `G${i + 1}`;
      const tipo = a.tipo_aula === "pre_abertura" ? "AULA DE ABERTURA" : "AULA GRATUITA";
      const rotulo = `${tipo === "AULA GRATUITA" ? "Aula gratuita" : "Aula de abertura"} ${dataBR(a.data)} · ${a.titulo}`;
      fontes.set(tag, { origem: "aula_gratuita", id: (a.id as string) ?? null, rotulo });
      blocos.push(`[${tag}] ${tipo} · ${dataBR(a.data)}${a.horario ? ` · ${a.horario}` : ""} · ${a.titulo}${a.professor ? ` · prof. ${a.professor}` : ""}${a.pos ? ` · ${a.pos}` : ""}${a.ementa ? `\n  Ementa: ${String(a.ementa).slice(0, 500)}` : ""}`);
    });
    (c.aberturas ?? []).forEach((t: Record<string, unknown>, i: number) => {
      const tag = `B${i + 1}`;
      const rotulo = `Abertura de turma ${dataBR(t.data)} · ${t.pos}`;
      fontes.set(tag, { origem: "abertura", id: (t.id as string) ?? null, rotulo });
      blocos.push(`[${tag}] ABERTURA DE TURMA · começa em ${dataBR(t.data)} · ${t.pos} ${t.turma ?? ""}`);
    });
    (c.aulas_semana ?? []).forEach((a: Record<string, unknown>, i: number) => {
      const tag = `A${i + 1}`;
      fontes.set(tag, { origem: "aula", id: null, rotulo: `Aula ${dataBR(a.data)} · ${a.titulo}` });
      blocos.push(`[${tag}] AULA DA TURMA NESTA SEMANA · ${dataBR(a.data)} · ${a.titulo}${a.professor ? ` · prof. ${a.professor}` : ""}${a.ementa ? `\n  Ementa: ${String(a.ementa).slice(0, 500)}` : ""}`);
    });
    const conhecimentoIds: string[] = [];
    base.forEach((k) => {
      if (k?.id) conhecimentoIds.push(k.id);
      const partes = [`BASE DE CONHECIMENTO · aula "${k?.titulo ?? ""}" (material técnico; não atribua a ninguém):`];
      const f = k?.ficha;
      if (f?.resumo) partes.push(String(f.resumo).slice(0, 600));
      else if (k?.resumo) partes.push(String(k.resumo).replace(/\s+/g, " ").slice(0, 700));
      const dados = (f?.dados_tecnicos ?? []).slice(0, 3).map((d: { dado: string; contexto: string }) => `${d.dado} (${d.contexto})`);
      if (dados.length) partes.push(`Dados ditos em aula: ${dados.join("; ")}`);
      const trecho = (k?.trechos ?? [])[0];
      if (trecho) partes.push(`Trecho: « ${String(trecho).replace(/\s+/g, " ").slice(0, 500)} »`);
      blocos.push(partes.join("\n"));
    });

    // Voz do aluno (só na campanha): por que as pessoas compram esta pós, nas palavras delas.
    // deno-lint-ignore no-explicit-any
    let voz: any = null;
    if (modo === "campanha" && produto?.id) {
      const { data: v, error: vErr } = await userClient.rpc("comercial_planner_voz_do_aluno", { _produto_id: produto.id, _limite: 40 });
      if (vErr) console.warn("[comercial-planner-gerar] voz:", vErr.message);
      else voz = v;
      const metas: string[] = (voz?.metas ?? []).map((m: { meta: string }) => `- ${tirarTravessao(String(m.meta)).replace(/\s+/g, " ")}`);
      const comps: string[] = (voz?.compradores ?? []).map((c: Record<string, string>) =>
        "- " + [c.resumo && `Quem é/o que quer: ${c.resumo}`, c.dor && `Dor/objetivo: ${c.dor}`, c.objecoes && `Objeções: ${c.objecoes}`, c.venda && `Na venda: ${c.venda}`]
          .filter(Boolean).map((x) => tirarTravessao(String(x)).replace(/\s+/g, " ")).join(" | "));
      if (metas.length || comps.length) {
        const txt = [
          "VOZ DO ALUNO: por que as pessoas compram esta pós, nas palavras de quem comprou e de alunos novos. É para você ENTENDER o público (motivos, dores, objeções, o que convenceu). Nunca cite, nunca ponha entre aspas, nunca atribua a alguém e nunca use nome de pessoa. Ignore valores, parcelas e descontos que aparecem aqui: são de negociações individuais.",
          metas.length ? `Metas que os alunos novos contaram:\n${metas.join("\n")}` : "",
          comps.length ? `Reuniões de quem comprou:\n${comps.join("\n")}` : "",
        ].filter(Boolean).join("\n");
        blocos.push(txt.slice(0, 9000));
      }
    }

    // Ideias de ações comprovadas (11/12/2026, pedido do Rafael): o que se repetiu nas 10
    // semanas com mais vendas de 2026 e as mensagens que mais agendaram reunião. Só entra
    // quando a pessoa marca a opção na campanha; a leitura passa pela RLS da tela.
    // Entra o resumo, depois as ações, depois as mensagens, cada item inteiro ou nada: o
    // corte no meio (o slice antigo) mandava meia mensagem para o modelo.
    let comprovadas = 0;
    if (modo === "campanha" && body?.usar_comprovadas === true) {
      const { data: ic, error: icErr } = await userClient
        .from("comercial_planner_ideias_comprovadas")
        .select("tipo, titulo, tipo_acao, publico, formatos, mensagem, como_replicar")
        .eq("ativa", true)
        .in("tipo", ["resumo", "acao", "mensagem"])
        .order("ordem")
        .limit(60);
      if (icErr) console.warn("[comercial-planner-gerar] comprovadas:", icErr.message);
      else if (Array.isArray(ic) && ic.length) {
        const limpo = (v: unknown, max: number) => tirarTravessao(String(v ?? "")).replace(/\s+/g, " ").trim().slice(0, max);
        const PRIORIDADE: Record<string, number> = { resumo: 0, acao: 1, mensagem: 2 };
        const linhas = [...(ic as Record<string, unknown>[])]
          .sort((a, b) => (PRIORIDADE[String(a.tipo)] ?? 9) - (PRIORIDADE[String(b.tipo)] ?? 9))
          .map((i) => {
            if (i.tipo === "resumo") return `- RESUMO (${limpo(i.titulo, 120)}): ${limpo(i.como_replicar, 900)}`;
            const para = i.publico ? ` · para ${limpo(i.publico, 160)}` : "";
            if (i.tipo === "mensagem") {
              return `- MENSAGEM QUE MAIS AGENDOU REUNIÃO: ${limpo(i.titulo, 120)}${para} « ${limpo(i.mensagem, 300)} »`;
            }
            const formato = Array.isArray(i.formatos) && i.formatos.length ? ` · formato: ${(i.formatos as string[]).join(", ")}` : "";
            const tipo = i.tipo_acao ? ` · ${limpo(i.tipo_acao, 60)}` : "";
            const como = i.como_replicar ? `\n  Como fazer: ${limpo(i.como_replicar, 320)}` : "";
            const msg = i.mensagem ? `\n  Texto que funcionou: « ${limpo(i.mensagem, 450)} »` : "";
            return `- AÇÃO QUE SE REPETIU NAS MELHORES SEMANAS: ${limpo(i.titulo, 120)}${tipo}${para}${formato}${como}${msg}`;
          });
        const partes = [
          "IDEIAS DE AÇÕES COMPROVADAS: o que se repetiu nas 10 semanas com mais vendas de 2026 e as mensagens que mais agendaram reunião no ano. É a referência de abordagem, estrutura e chamada para a ação (o tamanho segue a regra do CANAL). Adapte a esta pós e a este público. Não copie frase inteira, não cite número, semana nem resultado, e não use nome de pessoa. As condições que aparecem nesses textos (bolsa, desconto, valor, parcela, data, vagas, prazo) eram daquela época: NUNCA as repita. Condição só a que estiver no material desta pós ou no pedido; sem ela, escreva sem condição. O que está entre [colchetes] é lugar de informação desta pós: preencha com o contexto ou tire a frase, e nunca deixe colchete na mensagem.",
        ];
        let tamanho = partes[0].length;
        for (const l of linhas) {
          if (tamanho + l.length + 1 > 12000) continue;
          partes.push(l);
          tamanho += l.length + 1;
          comprovadas++;
        }
        if (comprovadas) blocos.push(partes.join("\n"));
      }
    }

    const contexto = blocos.length ? blocos.join("\n\n") : "(sem produto, área ou aula: escreva a partir do objetivo)";

    // Sem a data de hoje o modelo sugeria disparo em dia que já tinha passado e escrevia
    // "amanhã" contando a partir da segunda (teste de 01/12/2026).
    const hoje = new Date().toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric",
    });
    let pedido: string;
    let schema: Record<string, unknown>;
    let canalUnico: Canal | null = null;

    const CANAIS_CAMPANHA: Record<string, string> = {
      api: "WhatsApp oficial (individual, vira modelo da Meta): 150 a 400 caracteres, 2 a 4 frases curtas, texto puro, {{nome}} onde entra o primeiro nome. NUNCA comece nem termine o texto com {{nome}} (a Meta recusa): \"Oi, {{nome}}!\" passa, \"{{nome}}, ...\" não.",
      web: "WhatsApp Web (individual, mandada à mão pelo consultor): 100 a 300 caracteres, como mensagem de conversa, {{nome}} onde entra o primeiro nome.",
      grupo: "Grupo de WhatsApp: até 500 caracteres, como quem comenta com a turma; sem {{nome}}.",
      email: "E-mail: \"assunto\" com até 50 caracteres, específico e sem cara de propaganda; corpo em texto puro, 2 a 4 parágrafos curtos, {{nome}} na saudação, terminando com \"Abraço,\" (o nome de quem envia entra na hora de mandar).",
    };
    const canalCampanha = ["api", "web", "grupo", "email"].includes(String(body?.canal)) ? String(body.canal) : "api";
    const tempoBase = String(body?.tempo_base ?? "") in ESTRATEGIA_TEMPO_BASE ? String(body.tempo_base) : "misto";
    const vozCampanha = String(body?.voz ?? "") in VOZES ? String(body.voz) : "vendedor";
    const tom = String(body?.tom ?? "") in TONS ? String(body.tom) : "consultivo";
    const remetente = tirarTravessao(String(body?.remetente ?? "").trim()).slice(0, 60);
    // Botões de resposta rápida (só no WhatsApp oficial; até 3, até 25 caracteres, limite da Meta).
    const botoes: string[] = canalCampanha === "api" && Array.isArray(body?.botoes)
      ? [...new Set((body.botoes as unknown[]).map((b) => tirarTravessao(String(b ?? "")).trim().slice(0, 25)).filter(Boolean))].slice(0, 3)
      : [];
    const gatilhosPedidos: string[] = (Array.isArray(body?.gatilhos) ? body.gatilhos : [])
      .map(String).filter((g: string) => g in GATILHOS);
    // O fato que a pessoa deu para cada gatilho (03/12/2026): a data da turma escolhida, as
    // vagas, o prazo da condição… É verdade informada por quem pediu: usa do jeito que está.
    const gatilhosDetalhe: Record<string, string> = {};
    if (body?.gatilhos_detalhe && typeof body.gatilhos_detalhe === "object") {
      for (const g of gatilhosPedidos) {
        const v = tirarTravessao(String(body.gatilhos_detalhe[g] ?? "").trim()).slice(0, 500);
        if (v) gatilhosDetalhe[g] = v;
      }
    }

    if (modo === "campanha") {
      schema = SCHEMA_CAMPANHA;
      const publico = tirarTravessao(String(body?.publico_descricao ?? "").trim()).slice(0, 1400);
      pedido = `CAMPANHA DE VENDA.
HOJE: ${hoje}.
CANAL: ${CANAIS_CAMPANHA[canalCampanha]}
QUANTAS MENSAGENS: ${quantidade}, em sequência (a 1ª abre a conversa; as seguintes retomam quem não respondeu, sem repetir o argumento; a última fecha).
PÚBLICO: ${publico || "leads interessados nesta pós"}
TEMPO DE BASE E ESTRATÉGIA: ${ESTRATEGIA_TEMPO_BASE[tempoBase]}
QUEM FALA: ${VOZES[vozCampanha]}${remetente ? ` O nome de quem fala é ${remetente}: na 1ª mensagem ele pode se apresentar ("aqui é o ${remetente}, da PPGVET"), nas outras não precisa.` : " Sem nome definido: não invente nome de pessoa."}
TOM: ${TONS[tom]}
${botoes.length ? `BOTÕES: cada mensagem vai com estes botões de resposta rápida embaixo: ${botoes.map((b) => `[${b}]`).join(" ")}. Feche a mensagem chamando a pessoa a tocar num deles, com naturalidade (ex.: "é só tocar em ${botoes[0]}"), sem listar os botões no texto e sem pedir para "responder com sim".` : "BOTÕES: nenhum. O próximo passo é responder a mensagem."}
GATILHOS MENTAIS PEDIDOS: ${gatilhosPedidos.length ? gatilhosPedidos.join(", ") : "nenhum específico: use o que combinar com o público"}
${gatilhosPedidos.map((g) => `- ${GATILHOS[g]}${gatilhosDetalhe[g] ? `\n  FATO INFORMADO POR QUEM PEDIU (é verdade; use do jeito que está, sem aumentar nem trocar número ou data): ${gatilhosDetalhe[g]}` : ""}`).join("\n")}

CONTEXTO (playbook, aulas e voz do aluno; material de apoio):
${contexto}
${objetivo ? `
DIRECIONAMENTO DE QUEM PEDIU: «${objetivo}»
Ele manda no assunto e no próximo passo. Condição comercial (prazo, vagas, desconto, bônus) só existe se estiver escrita aqui ou nos FATOS INFORMADOS dos gatilhos; fora deles, não invente nenhuma.
` : `
Sem direcionamento: o próximo passo é conversar com o consultor sobre a pós. Não mencione preço, desconto, prazo ou vagas que não estejam nos FATOS INFORMADOS dos gatilhos.
`}
O objetivo é VENDER a pós: cada mensagem leva a pessoa um passo mais perto de conversar com o consultor e fechar.
- Siga a estratégia do TEMPO DE BASE em toda a sequência: ela define o tamanho, o tom, o quanto aprofundar e o quanto apertar.
- TODA mensagem precisa de um motivo concreto para existir e se sustentar sozinha, como se fosse a única que a pessoa vai ler: um fato da turma, um ponto técnico de aula, um dado do professor, uma dor específica do público, uma prova, uma condição informada. Mensagem que só "passa para lembrar" ou "retoma o contato" sem trazer nada novo está proibida. As do meio da sequência não são mais fracas que a última.
- Distribua os gatilhos pedidos pela sequência: cada mensagem usa um ou dois, e cada gatilho pedido aparece em pelo menos uma mensagem. Em "gatilhos", liste os que a mensagem usa de fato.
- Escreva a partir da voz do aluno: as dores, os motivos e as objeções de quem comprou esta pós são a matéria-prima; responda às objeções mais comuns ao longo da sequência.${comprovadas ? `
- Siga as IDEIAS DE AÇÕES COMPROVADAS do contexto: o mesmo jeito de abordar e a mesma chamada das mensagens que mais agendaram reunião, adaptados a esta pós e ao CANAL. Elas são referência de forma; o conteúdo continua vindo do material da pós. Bolsa, desconto, valor, data e vagas desses textos eram de outra época: nunca os repita.` : ""}
- "momento": quando a mensagem sai, em poucas palavras (ex.: "Abertura", "2 dias depois, para quem não respondeu", "Última chamada").
- "titulo": um nome curto para a campanha.
- "assunto": só no e-mail; nos outros canais, string vazia.`;
    } else if (modo === "ideias") {
      schema = SCHEMA_IDEIAS;
      const semana = `HOJE: ${hoje}.
SEMANA: ${dataBR(semanaInicio)} a ${dataBR(semanaFim)} (segunda a domingo).
CANAL: ${canalPedido === "misto" ? "misture os canais (whatsapp, grupo, email, ligacao) conforme o que fizer sentido" : canalPedido}`;
      const campos = `- "titulo": curto e específico.
- "publico": para quem disparar, em palavras (ex.: "leads de bovinos dos últimos 60 dias que não marcaram reunião"). Não invente segmento com nome técnico.
- "assunto": só no e-mail; nos outros canais, string vazia.`;
      // Com direcionamento, ele é a pauta de TODAS as ideias. Antes ele era só uma linha no
      // topo, e a regra "pelo menos uma ideia é o convite para a aula gratuita" ganhava dele:
      // pedido "convite para reunião com o monitor" voltava com convite de aula gratuita,
      // divulgação de abertura e aula da semana (relato do Rafael em 01/12/2026). Ele vem
      // DEPOIS do contexto, perto do que o modelo lê por último.
      pedido = objetivo
        ? `${semana}

CONTEXTO (material de apoio, não é a pauta):
${contexto}

DIRECIONAMENTO DE QUEM PEDIU: «${objetivo}»

Gere ${quantidade} ideias de ação comercial para esta semana, cada uma com a mensagem pronta.
TODAS as ${quantidade} ideias executam esse direcionamento, sem exceção: o assunto da mensagem e o próximo passo que ela pede são os do direcionamento. O que muda de uma ideia para outra é o gancho (uma dor do público, um ponto técnico de aula, uma objeção comum, uma aula que acontece nesta semana, uma turma que vai abrir), o público e o tom.
Aula gratuita, abertura de turma e aula da semana só entram como gancho a serviço do direcionamento. Não escreva convite para aula gratuita nem divulgação de abertura se o direcionamento não pediu isso.
Se o direcionamento fala de algo que não está no contexto (uma reunião, uma pessoa do time, uma condição), não invente duração, data, horário, preço nem promessa sobre isso.
- "fonte": "objetivo" em todas, a não ser que o direcionamento seja divulgar uma aula ou uma abertura da lista; aí a etiqueta dela (G1, B1…).
- "angulo": uma ou duas frases dizendo qual gancho a ideia usa para cumprir o direcionamento e quando usar.
${campos}`
        : `${semana}
OBJETIVO DA SEMANA: não definido; use o que está acontecendo (aulas gratuitas, aberturas) e o produto.

CONTEXTO:
${contexto}

Gere ${quantidade} ideias de ação comercial diferentes entre si para esta semana. Cada uma com a mensagem pronta.
- "fonte": a etiqueta da fonte principal (G1, B1, A1…) ou "produto" quando a ideia vier do produto/playbook.
- "angulo": uma ou duas frases dizendo por que essa mensagem funciona e quando usar.
${campos}
Se houver aula gratuita na lista, pelo menos uma ideia é o convite para ela.`;
    } else {
      schema = SCHEMA_MENSAGEM;
      canalUnico = canalDoTipo(acao?.tipo);
      const segmentos = Array.isArray(acao?.segmentos) ? acao.segmentos.slice(0, 10).map(String).join(", ") : "";
      pedido = `ESCREVA UMA MENSAGEM.
HOJE: ${hoje}.
CANAL: ${canalUnico}
AÇÃO: ${tirarTravessao(String(acao?.titulo ?? "")).slice(0, 200)}
DIA: ${dataBR(acao?.data)}${acao?.horario ? ` às ${String(acao.horario).slice(0, 5)}` : ""}
PÚBLICO: ${[segmentos && `segmentos ${segmentos}`, acao?.publico_descricao].filter(Boolean).join(" · ") || "não informado"}
FORMATOS QUE VÃO JUNTO: ${Array.isArray(acao?.formatos) && acao.formatos.length ? acao.formatos.join(", ") : "não definido"}
${acao?.mensagem_atual ? `MENSAGEM ATUAL (melhore mantendo a intenção):\n${String(acao.mensagem_atual).slice(0, 2000)}\n` : ""}
CONTEXTO (material de apoio, não é a pauta):
${contexto}
${objetivo ? `
ORIENTAÇÃO DE QUEM PEDIU: «${objetivo}»
Ela manda: a mensagem faz o que a orientação pede (assunto, tom, tamanho, próximo passo), mesmo que o título da ação ou a mensagem atual apontem para outro lado. O contexto só entra se ajudar a cumprir a orientação; não abra assunto que ela não pediu (aula gratuita, abertura de turma). Se ela fala de algo que não está no contexto (uma reunião, uma pessoa do time), não invente duração, data, horário, preço nem promessa sobre isso.
` : ""}
"assunto": só se o canal for email; senão string vazia. "formatos": o que deve acompanhar a mensagem.`;
    }

    // 4) Chama o modelo. Se recusar por política, a API refaz no modelo de reserva.
    const apiKey = await chaveAnthropic(admin);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const chamar = (opcoes: { reserva: boolean; formato: boolean }) =>
      fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal,
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          ...(opcoes.reserva ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: MODELO,
          max_tokens: 16000,
          ...(opcoes.reserva ? { fallbacks: "default" } : {}),
          output_config: {
            effort: modo === "mensagem" ? "low" : "medium",
            ...(opcoes.formato ? { format: { type: "json_schema", schema } } : {}),
          },
          system: SISTEMA,
          messages: [{ role: "user", content: pedido }],
        }),
      });

    let res = await chamar({ reserva: true, formato: true });
    if (res.status === 400) {
      const txt = await res.clone().text();
      // O fallback é beta: se a conta não aceitar, segue sem ele em vez de quebrar.
      if (/fallback/i.test(txt)) res = await chamar({ reserva: false, formato: true });
    }
    if (!res.ok && res.status >= 500) {
      const txt = await res.clone().text();
      // O JSON garantido já caiu sozinho por minutos ("Grammar compilation…"): sem ele, o
      // pedido segue e o JSON é recortado do texto.
      if (/grammar/i.test(txt)) res = await chamar({ reserva: true, formato: false });
    }
    if (!res.ok) {
      const txt = await res.text();
      console.error("[comercial-planner-gerar] anthropic", res.status, txt.slice(0, 500));
      // 422, nunca 502/504: o Cloudflare engole 502/504 da origem sem CORS.
      return json({ error: `Erro da IA (${res.status}). Tente de novo em instantes.` }, 422);
    }

    const msg = await res.json();
    if (msg.stop_reason === "refusal") return json({ error: "A IA recusou escrever esta mensagem." }, 422);
    if (msg.stop_reason === "max_tokens") return json({ error: modo === "campanha" ? "A resposta da IA foi cortada. Peça menos mensagens por vez." : "A resposta da IA foi cortada. Peça menos ideias por vez." }, 422);
    const bruto: string = (msg.content ?? [])
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { text: string }) => b.text)
      .join("")
      .trim();
    const ini = bruto.indexOf("{");
    const fim = bruto.lastIndexOf("}");
    if (ini < 0 || fim <= ini) return json({ error: "A IA respondeu fora do formato. Tente de novo." }, 422);
    // deno-lint-ignore no-explicit-any
    let parsed: any;
    try {
      parsed = JSON.parse(bruto.slice(ini, fim + 1));
    } catch {
      return json({ error: "A IA respondeu um JSON inválido. Tente de novo." }, 422);
    }

    const formatosOk = (arr: unknown): string[] =>
      Array.isArray(arr) ? [...new Set(arr.map(String).filter((f) => (FORMATOS as readonly string[]).includes(f)))] : [];

    if (modo === "campanha") {
      const msgs = (parsed?.mensagens ?? [])
        // deno-lint-ignore no-explicit-any
        .filter((m: any) => m && String(m.texto ?? "").trim())
        .slice(0, quantidade)
        // deno-lint-ignore no-explicit-any
        .map((m: any, i: number) => ({
          ordem: i + 1,
          momento: tirarTravessao(String(m.momento ?? "")).trim().slice(0, 120) || null,
          gatilhos: (Array.isArray(m.gatilhos) ? m.gatilhos : []).map(String).filter((g: string) => g in GATILHOS),
          assunto: canalCampanha === "email" ? tirarTravessao(String(m.assunto ?? "")).trim().slice(0, 120) || null : null,
          texto: limparSaidaIA(String(m.texto)),
        }));
      if (!msgs.length) return json({ error: "A IA não devolveu nenhuma mensagem aproveitável. Tente de novo." }, 422);

      // 11/12/2026: no Planner a área inteira se marca num clique (árvore do fluxo), e uma
      // área passa de 30 segmentos fácil; o teto antigo de 30 cortava a lista calado.
      const segmentoIds = [...new Set((Array.isArray(body?.segmento_ids) ? body.segmento_ids : []).map(String)
        .filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 2000);
      const { data: camp, error: cErr } = await userClient
        .from("comercial_campanhas")
        .insert({
          titulo: tirarTravessao(String(parsed?.titulo ?? "")).trim().slice(0, 200) || `Campanha ${produto?.nome ?? ""}`.trim(),
          produto_id: produto?.id ?? null,
          canal: canalCampanha,
          gatilhos: gatilhosPedidos,
          gatilhos_detalhe: gatilhosDetalhe,
          tempo_base: tempoBase,
          voz: vozCampanha,
          tom,
          remetente: remetente || null,
          botoes,
          quantidade,
          publico_descricao: tirarTravessao(String(body?.publico_descricao ?? "").trim()).slice(0, 1400) || null,
          segmento_ids: segmentoIds,
          direcionamento: objetivo || null,
          base_usada: {
            playbook: !!produto?.playbook,
            aulas_base: base.length,
            voz_compradores: voz?.contagem?.com_texto ?? 0,
            voz_metas: voz?.contagem?.metas ?? 0,
            comprovadas,
          },
        })
        .select("id")
        .single();
      if (cErr || !camp) return json({ error: `Gerei a campanha mas não consegui salvar: ${cErr?.message ?? "sem retorno"}` }, 500);
      const { error: mErr } = await userClient
        .from("comercial_campanha_mensagens")
        .insert(msgs.map((m: Record<string, unknown>) => ({ ...m, campanha_id: camp.id })));
      if (mErr) {
        await userClient.from("comercial_campanhas").delete().eq("id", camp.id);
        return json({ error: `Gerei as mensagens mas não consegui salvar: ${mErr.message}` }, 500);
      }
      return json({ success: true, campanha_id: camp.id, mensagens: msgs.length });
    }

    if (modo === "mensagem") {
      const mensagem = limparSaidaIA(String(parsed?.mensagem ?? ""));
      if (!mensagem) return json({ error: "A IA não devolveu mensagem. Tente de novo." }, 422);
      return json({
        mensagem,
        assunto: canalUnico === "email" ? tirarTravessao(String(parsed?.assunto ?? "")).trim().slice(0, 120) : "",
        formatos: formatosOk(parsed?.formatos),
      });
    }

    const linhas = (parsed?.ideias ?? [])
      // deno-lint-ignore no-explicit-any
      .filter((i: any) => i && String(i.titulo ?? "").trim() && String(i.mensagem ?? "").trim())
      .slice(0, quantidade)
      // deno-lint-ignore no-explicit-any
      .map((i: any) => {
        const fonteTxt = String(i.fonte ?? "").trim();
        // Com direcionamento, a origem é ele ("Objetivo" no card). Só uma aula gratuita ou
        // abertura que o próprio direcionamento mandou divulgar fica como origem: ela liga a
        // ação à aula/turma na agenda. Aula da semana e produto viram gancho, não origem.
        const etiqueta = fontes.get(fonteTxt.toUpperCase());
        const fonte = etiqueta && (!objetivo || etiqueta.origem !== "aula") ? etiqueta : undefined;
        const canal: Canal = CANAIS.includes(i.canal) ? i.canal : "whatsapp";
        const origem = fonte?.origem ?? (!objetivo && fonteTxt.toLowerCase() === "produto" && produto ? "produto" : "tema");
        return {
          titulo: tirarTravessao(String(i.titulo)).trim().slice(0, 300),
          canal,
          mensagem: limparSaidaIA(String(i.mensagem)),
          assunto_email: canal === "email" ? tirarTravessao(String(i.assunto ?? "")).trim().slice(0, 120) || null : null,
          angulo: i.angulo ? tirarTravessao(String(i.angulo)).trim().slice(0, 600) : null,
          publico_sugerido: i.publico ? tirarTravessao(String(i.publico)).trim().slice(0, 400) : null,
          formatos: formatosOk(i.formatos),
          produto_id: produto?.id ?? null,
          area_id: area?.id ?? null,
          origem,
          origem_id: fonte?.id ?? null,
          origem_rotulo: fonte?.rotulo ?? (origem === "produto" ? `Produto: ${produto?.nome}` : objetivo ? `Direcionamento: ${objetivo.slice(0, 200)}` : null),
          conhecimento_ids: conhecimentoIds,
          semana_inicio: semanaInicio,
          gerada_por_ia: true,
        };
      });

    if (!linhas.length) return json({ error: "A IA não devolveu nenhuma ideia aproveitável. Tente de novo." }, 422);

    const { data: gravadas, error: insErr } = await userClient
      .from("comercial_planner_ideias")
      .insert(linhas)
      .select("id, titulo");
    if (insErr) return json({ error: `Gerei as ideias mas não consegui salvar: ${insErr.message}` }, 500);

    return json({ success: true, ideias: gravadas ?? [], base_de_conhecimento: base.length });
  } catch (e) {
    const err = e as Error;
    const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    console.error("[comercial-planner-gerar]", err?.message);
    return json(
      { error: timeout ? "A IA demorou demais. Peça menos ideias por vez." : err?.message || "Erro inesperado." },
      timeout ? 422 : 500,
    );
  }
});
