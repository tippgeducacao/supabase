// Como a IA lê o nome de uma graduação que veio do cadastro ("Médico Veterinário (a)", "engenheiro_agrônomo").
//
// Até 29/12/2026 o nome fora da lista era ADIVINHADO por semelhança de palavras: "Médico (a)" virava Medicina
// Veterinária, "Engenheiro de Pesca" e "Engenharia Civil" viravam Engenharia de Alimentos. Agora só
// vale nome conhecido; o que não está aqui fica como veio e a IA PERGUNTA qual é a graduação.

export const FORMACOES_OFICIAIS = [
  'Medicina Veterinária', 'Medicina', 'Agronomia', 'Zootecnia', 'Biologia',
  'Engenharia de Alimentos', 'Engenharia de Produção', 'Administração',
  'Direito', 'Estudante', 'Outra área', 'Sem formação superior',
];

const NOMES_CONHECIDOS: Record<string, string> = {
  // Médico Veterinário
  'medico veterinario': 'Medicina Veterinária',
  'medico veterinario formado': 'Medicina Veterinária',
  'medico veterinaria': 'Medicina Veterinária',
  'medicina veterinaria': 'Medicina Veterinária',
  'med vet': 'Medicina Veterinária',
  'veterinaria': 'Medicina Veterinária',
  'veterinario': 'Medicina Veterinária',
  'medica veterinaria': 'Medicina Veterinária',
  'vet': 'Medicina Veterinária',
  'mvz': 'Medicina Veterinária',
  'dvm': 'Medicina Veterinária',
  // Médico (de gente): formação própria, nunca Medicina Veterinária (29/12/2026)
  'medico': 'Medicina',
  'medica': 'Medicina',
  'medicina humana': 'Medicina',
  // Engenheiro Agrônomo
  'engenheiro agronomo': 'Agronomia',
  'eng agronomo': 'Agronomia',
  'engenharia agronomica': 'Agronomia',
  'agronomia': 'Agronomia',
  'agronomo': 'Agronomia',
  // Zootecnista
  'zootecnista': 'Zootecnia',
  'zootecnia': 'Zootecnia',
  // Biólogo
  'biologo': 'Biologia',
  'biologa': 'Biologia',
  'ciencias biologicas': 'Biologia',
  'biologia': 'Biologia',
  // Engenheiro de Alimentos
  'engenheiro de alimentos': 'Engenharia de Alimentos',
  'eng alimentos': 'Engenharia de Alimentos',
  'engenharia alimentos': 'Engenharia de Alimentos',
  'engenharia de alimentos': 'Engenharia de Alimentos',
  // Engenheiro de Produção
  'engenheiro de producao': 'Engenharia de Produção',
  'eng producao': 'Engenharia de Produção',
  'engenharia producao': 'Engenharia de Produção',
  'engenharia de producao': 'Engenharia de Produção',
  // Administrador / Contador
  'administrador contador': 'Administração',
  'administracao contabilidade': 'Administração',
  'administrador': 'Administração',
  'administradora': 'Administração',
  'contador': 'Administração',
  'contadora': 'Administração',
  'administracao de empresas': 'Administração',
  'adm': 'Administração',
  'administracao': 'Administração',
  'contabilidade': 'Administração',
  // Advogado
  'advogado': 'Direito',
  'advogada': 'Direito',
  'direito': 'Direito',
  // Estudante
  'estudante da area': 'Estudante',
  'estudante': 'Estudante',
  // Outra área
  'sou formado em outra area': 'Outra área',
  'formado em outra area': 'Outra área',
  'outra area': 'Outra área',
  'outra formacao': 'Outra área',
  'outras formacoes': 'Outra área',
  // Sem formação
  'nao possuo formacao': 'Sem formação superior',
  'sem formacao': 'Sem formação superior',
  'sem graduacao': 'Sem formação superior',
  'sem formacao superior': 'Sem formação superior',
};

// "Bacharelado em X", "Licenciatura plena em X": o grau não muda a graduação. "Técnico" e "tecnólogo" mudam: ficam.
const GRAU = /^(?:bacharel(?:ado)?|licenciatura|licenciad[oa]|graduacao|graduad[oa]|formad[oa])(?: plena)? (?:em|de) /;

function normalizar(nome: string): string {
  return nome
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/ a(?= |$)/g, '') // o "(a)" de "Médico Veterinário (a)"
    .replace(/\s+/g, ' ')
    .trim();
}

const POR_NOME = new Map<string, string>([
  ...Object.entries(NOMES_CONHECIDOS).map(([nome, oficial]): [string, string] => [normalizar(nome), oficial]),
  ...FORMACOES_OFICIAIS.map((oficial): [string, string] => [normalizar(oficial), oficial]),
]);

/** A graduação oficial daquele nome, ou o próprio texto quando o nome não é conhecido. */
export function encontrarFormacao(informada: string | null | undefined): string {
  if (!informada) return informada ?? '';
  const nome = normalizar(informada);
  return POR_NOME.get(nome) ?? POR_NOME.get(nome.replace(GRAU, '')) ?? informada;
}
