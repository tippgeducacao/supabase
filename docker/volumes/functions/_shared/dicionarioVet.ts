// Dicionário vet: dono único dos termos, nomes das marcas e erros de português da Central de Ideias.
// Todo texto de IA segue `glossario()`; `corrigir()` arruma sozinho só o que é erro em qualquer frase.

/** [termo certo, área, nota, { erro: correção }] */
export type Verbete = [string, string, string, Record<string, string>?];

export const DICIONARIO: Verbete[] = [
  ["Mais Rúmen Podcast", "Nossas marcas", "Rúmen com acento. @maisrumenpc.", {"Mais Rumen": "Mais Rúmen", "Mais Rumem": "Mais Rúmen"}],
  ["SuinoCast", "Nossas marcas", "S e C maiúsculos, junto. @suinocast.", {"Suíno Cast": "SuinoCast", "SuínoCast": "SuinoCast", "Suinocast": "SuinoCast"}],
  ["O Aviário Podcast", "Nossas marcas", "Aviário com acento. @oaviariopodcast.", {"O Aviario": "O Aviário"}],
  ["Mundo Pet Podcast", "Nossas marcas", "O Pet Food Podcast mudou de nome em 30/12/2026: agora é sempre Mundo Pet. O @ ainda é @petfoodpodcast."],
  ["PPGVET", "Nossas marcas", "Tudo maiúsculo. @ppgvet_oficial.", {"PPGVet": "PPGVET", "Ppgvet": "PPGVET"}],
  ["PPG Educação", "Nossas marcas", "@ppg.educacao."],
  ["Academia Suína", "Nossas marcas", "Suína com acento. @academiasuina.", {"Academia Suina": "Academia Suína"}],
  ["Academia da Pecuária", "Nossas marcas", "Pecuária com acento. @aacademiadapecuaria.", {"Academia da Pecuaria": "Academia da Pecuária"}],
  ["médico-veterinário / médica-veterinária", "Profissão e ensino", "Com hífen quando nomeia o profissional (forma usada pelo CFMV). Plural: médicos-veterinários, médicas-veterinárias.", {"medico veterinario": "médico-veterinário", "medica veterinaria": "médica-veterinária", "médico veterinário": "médico-veterinário", "médica veterinária": "médica-veterinária", "medicos veterinarios": "médicos-veterinários", "médicos veterinários": "médicos-veterinários", "medicas veterinarias": "médicas-veterinárias", "médicas veterinárias": "médicas-veterinárias"}],
  ["Medicina Veterinária", "Profissão e ensino", "Com maiúsculas quando é o curso ou a área.", {"medicina veterinaria": "Medicina Veterinária"}],
  ["pós-graduação", "Profissão e ensino", "Sempre com acento e hífen. Também pós-graduando, pós-graduada.", {"pos graduação": "pós-graduação", "pós graduação": "pós-graduação", "pos-graduação": "pós-graduação", "pós-graduaçao": "pós-graduação", "pos graduacao": "pós-graduação", "pos-graduacao": "pós-graduação"}],
  ["lato sensu / stricto sensu", "Profissão e ensino", "Expressões latinas, sem hífen (em itálico quando possível). Lato sensu = especialização; stricto sensu = mestrado e doutorado.", {"latu sensu": "lato sensu", "lato-sensu": "lato sensu", "strictu sensu": "stricto sensu", "stricto-sensu": "stricto sensu"}],
  ["CRMV / CFMV", "Profissão e ensino", "Conselho Regional / Conselho Federal de Medicina Veterinária."],
  ["residência em Medicina Veterinária", "Profissão e ensino", "Programa de pós-graduação em serviço."],
  ["zootecnista", "Profissão e ensino", "Profissional de Zootecnia."],
  ["bem-estar animal", "Profissão e ensino", "Com hífen.", {"bem estar animal": "bem-estar animal", "bem-estar-animal": "bem-estar animal"}],
  ["biosseguridade", "Sanidade", "Produção animal: medidas que impedem a entrada e a saída de doenças na granja. Biossegurança é outra coisa (laboratório, hospital, proteção de pessoas). As duas com SS.", {"biosegurança": "biossegurança", "biosseguranca": "biossegurança", "bio-seguridade": "biosseguridade", "bioseguridade": "biosseguridade"}],
  ["Saúde Única", "Sanidade", "Tradução de One Health: saúde humana, animal e ambiental juntas."],
  ["zoonose", "Sanidade", "Doença transmitida entre animais e pessoas.", {"zoonoze": "zoonose"}],
  ["antimicrobiano / resistência antimicrobiana", "Sanidade", "Prefira antimicrobiano a antibiótico quando falar de uso responsável.", {"anti-microbiano": "antimicrobiano"}],
  ["anamnese", "Sanidade", "Entrevista clínica com o tutor ou o produtor.", {"anaminese": "anamnese"}],
  ["vermifugação / vermífugo", "Sanidade", "", {"vermifugaçao": "vermifugação"}],
  ["rúmen", "Bovinos", "Com acento. Plural: rúmens. Ruminante, ruminação.", {"rumen": "rúmen", "rumem": "rúmen"}],
  ["retículo, omaso, abomaso", "Bovinos", "Os outros compartimentos do estômago dos ruminantes.", {"abomazo": "abomaso", "omazo": "omaso"}],
  ["acidose ruminal", "Bovinos", "Queda do pH do rúmen por excesso de carboidrato fermentável."],
  ["cetose", "Bovinos", "Distúrbio metabólico do início da lactação."],
  ["hipocalcemia (febre do leite)", "Bovinos", "Queda de cálcio no sangue perto do parto."],
  ["deslocamento de abomaso", "Bovinos", ""],
  ["período de transição", "Bovinos", "Do pré-parto ao pós-parto (cerca de 3 semanas antes a 3 semanas depois)."],
  ["pré-parto / pós-parto / periparto", "Bovinos", "Pré e pós com hífen; periparto junto.", {"pre-parto": "pré-parto", "pós parto": "pós-parto", "peri-parto": "periparto"}],
  ["mastite", "Bovinos", "Inflamação da glândula mamária (mamite é sinônimo regional).", {"mastíte": "mastite", "mastiti": "mastite"}],
  ["CCS — contagem de células somáticas", "Bovinos", "Indicador de mastite e qualidade do leite."],
  ["CPP — contagem padrão em placas", "Bovinos", "Nome atual (IN 76/2018 do MAPA) da antiga CBT. Na primeira vez, escrever \"CPP (antiga CBT)\"."],
  ["ordenha / ordenhadeira / sala de ordenha", "Bovinos", "Carrossel = ordenha rotativa.", {"ordenhamento": "ordenha"}],
  ["free-stall / compost barn / tie-stall", "Bovinos", "Sistemas de confinamento. Free-stall e tie-stall com hífen.", {"free stall": "free-stall", "freestall": "free-stall", "compost-barn": "compost barn"}],
  ["vaca em lactação / vaca seca / período seco", "Bovinos", ""],
  ["colostro / colostragem", "Bovinos", "Primeiro leite; colostragem é o manejo de fornecer colostro ao bezerro."],
  ["bezerro, bezerra, novilha, garrote, boi, touro", "Bovinos", "Novilha: fêmea jovem antes do primeiro parto. Primípara: primeiro parto; multípara: dois ou mais."],
  ["ECC — escore de condição corporal", "Bovinos", ""],
  ["casqueamento / dermatite digital / laminite", "Bovinos", "Saúde de cascos."],
  ["silagem / pré-secado / volumoso", "Nutrição", "", {"silágem": "silagem", "pre-secado": "pré-secado"}],
  ["RTM — ração total misturada", "Nutrição", "Em inglês, TMR. Vagão misturador (vagão de ração)."],
  ["MS — matéria seca / FDN — fibra em detergente neutro", "Nutrição", ""],
  ["tristeza parasitária bovina (TPB)", "Sanidade", "Babesiose e anaplasmose."],
  ["mosca-dos-chifres / carrapato", "Sanidade", "Mosca-dos-chifres com hífens.", {"mosca dos chifres": "mosca-dos-chifres"}],
  ["brucelose / tuberculose / febre aftosa", "Sanidade", ""],
  ["IATF — inseminação artificial em tempo fixo", "Reprodução", "", {"IA em tempo fixo": "IATF", "I.A.T.F.": "IATF"}],
  ["inseminação artificial (IA)", "Reprodução", "", {"insiminação": "inseminação"}],
  ["sêmen / dose de sêmen", "Reprodução", "Com acento circunflexo.", {"semen": "sêmen"}],
  ["cio (estro)", "Reprodução", ""],
  ["prenhez / diagnóstico de gestação", "Reprodução", "Gestação em animais. Ultrassonografia para o diagnóstico.", {"ultra-sonografia": "ultrassonografia", "ultrasonografia": "ultrassonografia"}],
  ["transferência de embriões (TE) / FIV", "Reprodução", "FIV = fecundação (ou fertilização) in vitro. Em gatos, FIV é outra coisa: vírus da imunodeficiência felina. Deixe claro pelo contexto."],
  ["puerpério / retenção de placenta / metrite", "Reprodução", ""],
  ["suinocultura / suinocultor", "Suínos", "", {"suinucultura": "suinocultura"}],
  ["leitão / leitões", "Suínos", "Plural leitões. Leitegada: os leitões de um parto.", {"leitãos": "leitões", "leitães": "leitões"}],
  ["matriz / matrizes", "Suínos", "Fêmea reprodutora do plantel."],
  ["marrã", "Suínos", "Fêmea jovem de reposição, ainda sem parto.", {"marran": "marrã"}],
  ["cachaço (varrão)", "Suínos", "Macho reprodutor."],
  ["maternidade, creche, crescimento, terminação", "Suínos", "Fases da produção."],
  ["desmame", "Suínos", "Leitões desmamados."],
  ["UPL — unidade produtora de leitões / ciclo completo", "Suínos", ""],
  ["parto (parição) / nascidos vivos / natimorto / mumificado", "Suínos", ""],
  ["escamoteador", "Suínos", "Abrigo aquecido dos leitões na maternidade.", {"escamotiador": "escamoteador"}],
  ["PSA — peste suína africana / PSC — peste suína clássica", "Suínos", ""],
  ["PCV2 — circovírus suíno tipo 2", "Suínos", ""],
  ["PRRS", "Suínos", "Síndrome reprodutiva e respiratória dos suínos (sigla em inglês)."],
  ["Mesomycoplasma hyopneumoniae", "Suínos", "Agente da pneumonia enzoótica. Nome atual; o antigo, Mycoplasma hyopneumoniae, ainda é comum e não é erro. Em itálico, gênero com maiúscula.", {"mycoplasma Hyopneumoniae": "Mycoplasma hyopneumoniae"}],
  ["avicultura / avicultor / aviário", "Aves", "Aviário = galpão das aves."],
  ["frango de corte / poedeira", "Aves", "Poedeira = galinha de postura.", {"poedera": "poedeira"}],
  ["pinto de um dia / pintinho", "Aves", ""],
  ["incubatório / eclosão / ovo fértil", "Aves", "", {"encubatório": "incubatório"}],
  ["postura comercial", "Aves", "Cor da casca vem da genética (linhagem) da ave; o valor nutricional do ovo é praticamente o mesmo."],
  ["conversão alimentar / densidade de alojamento", "Aves", ""],
  ["cama de frango / cama do aviário", "Aves", ""],
  ["influenza aviária (IAAP)", "Aves", "IAAP = influenza aviária de alta patogenicidade. Gripe aviária na linguagem popular."],
  ["doença de Newcastle", "Aves", "Newcastle com maiúscula.", {"newcastle": "Newcastle"}],
  ["Salmonella / salmonelose", "Aves", "Gênero em itálico e maiúsculo; a doença em minúsculo."],
  ["coccidiose / bronquite infecciosa", "Aves", ""],
  ["tutor / tutora", "Pets", "Preferível a dono na comunicação veterinária."],
  ["cão, cães, canino / gato, felino", "Pets", ""],
  ["antirrábica", "Pets", "Junto e com RR (Acordo Ortográfico).", {"anti-rábica": "antirrábica", "antirábica": "antirrábica"}],
  ["V8 / V10", "Pets", "Vacinas polivalentes de cães."],
  ["leishmaniose visceral canina (LVC)", "Pets", "", {"leishimaniose": "leishmaniose", "leshmaniose": "leishmaniose"}],
  ["FIV / FeLV", "Pets", "Vírus da imunodeficiência felina / vírus da leucemia felina."],
  ["castração", "Pets", "Orquiectomia no macho; OSH na fêmea."],
  ["dermatite atópica / otite", "Pets", ""],
  ["pet food / palatabilidade / alimento completo", "Nutrição", "Alimento úmido = sachê e lata."],
  ["premix (pré-mistura) / núcleo", "Nutrição", "", {"pré-mix": "premix"}],
  ["probiótico / prebiótico / aditivo", "Nutrição", ""],
  ["micotoxinas / aflatoxina", "Nutrição", "", {"micotocsina": "micotoxina"}],
  ["sal mineral / suplementação", "Nutrição", ""],
  ["em nível de", "Português", "Use em nível de (ou no que diz respeito a).", {"a nível de": "em nível de"}],
  ["a fim de", "Português", "Separado quando é finalidade. Afim (junto) é adjetivo: áreas afins. Evite: afim de."],
  ["com certeza", "Português", "", {"concerteza": "com certeza", "com serteza": "com certeza"}],
  ["a partir de", "Português", "Sem crase: não há crase antes de verbo.", {"à partir": "a partir"}],
  ["faz dois anos", "Português", "Fazer indicando tempo não vai para o plural. Evite: fazem dois anos."],
  ["houve / havia", "Português", "Haver no sentido de existir fica no singular: houve muitos casos.", {"houveram muitos": "houve muitos", "houveram muitas": "houve muitas", "haviam muitos": "havia muitos", "haviam muitas": "havia muitas"}],
  ["há dez anos (ou dez anos atrás)", "Português", "Não junte há e atrás. Evite: há dez anos atrás."],
  ["seja / esteja", "Português", "", {"seje": "seja", "esteje": "esteja"}],
  ["menos", "Português", "Não varia.", {"menas": "menos"}],
  ["exceção", "Português", "", {"excessão": "exceção", "excesão": "exceção"}],
  ["para eu fazer", "Português", "Antes de verbo no infinitivo, eu (não mim). Evite: para mim fazer."],
  ["mas / mais", "Português", "Mas = porém; mais = quantidade."],
  ["a gente / agente", "Português", "A gente = nós (separado). Agente = quem age, agente infeccioso."],
  ["por que / porque / por quê / porquê", "Português", "Pergunta: por que? No fim da frase: por quê? Resposta: porque. Substantivo: o porquê."],
  ["vem / vêm, tem / têm", "Português", "Plural de vir e ter leva acento: eles vêm, elas têm."],
  ["crase", "Português", "Às 8h, à tarde, à disposição, à medida que. Nunca antes de verbo nem, em regra, de palavra masculina."],
  ["reticências", "Português", "São três pontos (...). Mais que isso é erro."],
  ["em vez de / ao invés de", "Português", "Em vez de = no lugar de. Ao invés de = ao contrário de."],
];

/** O dicionário em texto, para o prompt da IA. */
export function glossario(): string {
  return DICIONARIO.map(([termo, , nota, trocas]) => {
    const erros = Object.keys(trocas ?? {});
    return `- ${termo}${nota ? `: ${nota}` : ""}${erros.length ? ` (nunca: ${erros.join(", ")})` : ""}`;
  }).join("\n");
}

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// #, @ e link não se corrige; nem a palavra do CTA ("Comente RUMEN"), que dispara o direct.
const INTOCAVEL = String.raw`https?:\/\/\S+|[#@][\p{L}\p{N}_.]+|(?<!\p{L})(?:comente|responda|digite|envie|mande)\s+["“'*]*[\p{L}\p{N}]+`;

const REGRAS = DICIONARIO.flatMap(([, , , trocas]) => Object.entries(trocas ?? {}))
  .sort(([a], [b]) => b.length - a.length)
  .map(([de, para]) => ({
    // Erro só de maiúscula (PPGVet, newcastle) compara exato; senão "corrigiria" o que já está certo.
    re: new RegExp(`(${INTOCAVEL})|(?<![\\p{L}\\p{N}_])${escapar(de)}(?![\\p{L}\\p{N}_])`, de.toLowerCase() === para.toLowerCase() ? "gu" : "giu"),
    para,
  }));

function comMaiusculas(original: string, para: string): string {
  if (original === original.toUpperCase() && original !== original.toLowerCase()) return para.toUpperCase();
  return /^\p{Lu}/u.test(original) ? para[0].toUpperCase() + para.slice(1) : para;
}

export function corrigir(texto: string): string {
  return REGRAS.reduce((t, { re, para }) => t.replace(re, (m, intocavel) => (intocavel ? m : comMaiusculas(m, para))), texto)
    .replace(/\.{4,}/g, "...")
    .replace(/ {2,}/g, " ");
}
