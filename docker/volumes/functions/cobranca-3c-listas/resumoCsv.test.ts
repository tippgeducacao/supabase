import { describe, expect, it } from 'vitest'
import { dividirLinhaCsv, resumirCsv } from './resumoCsv.ts'

describe('resumo do CSV de barrados do 3C', () => {
  it('conta o arquivo inteiro por motivo e por DDD', () => {
    const csv = [
      'phone,reason',
      '11999990001,Filtro inteligente 3C',
      '11999990002,Não perturbe',
      '5521999990003,Filtro inteligente 3C',
      '"31999990004","Filtro inteligente 3C"',
      '',
    ].join('\r\n')
    expect(resumirCsv(csv)).toEqual({
      linhas: 4,
      colunas: ['phone', 'reason'],
      por_motivo: { 'Filtro inteligente 3C': 3, 'Não perturbe': 1 },
      por_ddd: { '11': 2, '21': 1, '31': 1 },
    })
  })

  it('respeita vírgula dentro de aspas', () => {
    expect(dividirLinhaCsv('1199,"Motivo, com virgula",x')).toEqual(['1199', 'Motivo, com virgula', 'x'])
    expect(dividirLinhaCsv('"a ""b"""')).toEqual(['a "b"'])
  })

  it('devolve null quando não é CSV com coluna de motivo', () => {
    expect(resumirCsv('<html>erro</html>')).toBeNull()
    expect(resumirCsv('')).toBeNull()
  })
})
