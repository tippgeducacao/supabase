// Resumo de um CSV devolvido pela API do 3C (ex.: `/campaigns/{c}/lists/{l}/filtered/csv`,
// que traz `phone,reason` de cada contato barrado na importacao). A acao `ler` corta o
// texto cru para nao estourar a resposta; este resumo conta o arquivo INTEIRO, por
// valor de cada coluna de motivo e por DDD do telefone.

export interface ResumoCsv {
  linhas: number
  colunas: string[]
  por_motivo: Record<string, number>
  por_ddd: Record<string, number>
}

// Divide uma linha de CSV respeitando aspas ("a,b" fica num campo so; "" vira ").
export function dividirLinhaCsv(linha: string): string[] {
  const campos: string[] = []
  let atual = ''
  let entreAspas = false
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]
    if (entreAspas) {
      if (c === '"' && linha[i + 1] === '"') { atual += '"'; i++ }
      else if (c === '"') entreAspas = false
      else atual += c
    } else if (c === '"') entreAspas = true
    else if (c === ',') { campos.push(atual); atual = '' }
    else atual += c
  }
  campos.push(atual)
  return campos.map((s) => s.trim())
}

const NOMES_DE_MOTIVO = ['reason', 'motivo', 'filter', 'filtro']
const NOMES_DE_TELEFONE = ['phone', 'telefone', 'number', 'numero']

// Devolve null quando o texto nao parece um CSV com coluna de motivo.
export function resumirCsv(texto: string): ResumoCsv | null {
  const linhas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '')
  if (linhas.length === 0) return null
  const colunas = dividirLinhaCsv(linhas[0]).map((c) => c.toLowerCase())
  const iMotivo = colunas.findIndex((c) => NOMES_DE_MOTIVO.includes(c))
  if (iMotivo < 0) return null
  const iTelefone = colunas.findIndex((c) => NOMES_DE_TELEFONE.includes(c))

  const por_motivo: Record<string, number> = {}
  const por_ddd: Record<string, number> = {}
  for (const linha of linhas.slice(1)) {
    const campos = dividirLinhaCsv(linha)
    const motivo = campos[iMotivo] || '(vazio)'
    por_motivo[motivo] = (por_motivo[motivo] ?? 0) + 1
    if (iTelefone >= 0) {
      let digitos = (campos[iTelefone] ?? '').replace(/\D/g, '')
      if (digitos.length >= 12 && digitos.startsWith('55')) digitos = digitos.slice(2)
      const ddd = digitos.length >= 10 ? digitos.slice(0, 2) : '(sem DDD)'
      por_ddd[ddd] = (por_ddd[ddd] ?? 0) + 1
    }
  }
  return { linhas: linhas.length - 1, colunas, por_motivo, por_ddd }
}
