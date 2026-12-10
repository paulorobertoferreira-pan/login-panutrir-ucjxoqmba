import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase/client'

// Exporta a meta do ciclo publicado no layout da planilha Meta_Nov-2026_v02.
// A agregação vem pronta da função `exportar_meta_publicada` (uma chamada, ~0,1 s no banco),
// que roda com as permissões de quem chama: a RLS de meta_linha continua valendo.
// Campos que o sistema não guarda (média 3M, troca 3M, % aumento, perfil, dias da semana,
// visitas e key account) ficam em branco, por decisão de quem pediu.

interface PromotorExport {
  sup: string
  sup_nome: string
  pro: string
  pro_nome: string
  branca: number
  especial: number
}

interface SemPromotorExport {
  cliente: string
  nome: string
  sup: string
  sup_nome: string
  branca: number
  especial: number
}

interface ExportMeta {
  mes: string
  status: string
  meta_diretoria: number | null
  linhas: number
  total: number
  branca: number
  especial: number
  promotores: PromotorExport[]
  sem_promotor: SemPromotorExport[]
}

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

const cent = (x: number) => Math.round(x * 100) / 100

async function carregarExport(mes: string): Promise<ExportMeta> {
  const db = supabase as unknown as {
    rpc: (
      nome: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: ExportMeta | null; error: { message: string } | null }>
  }
  const { data, error } = await db.rpc('exportar_meta_publicada', { p_mes: mes })
  if (error) throw new Error(error.message)
  if (!data) throw new Error('A exportação não devolveu dados.')
  return data
}

export async function exportarMetaPublicada(mes: string): Promise<{ arquivo: string; linhas: number }> {
  const m = await carregarExport(mes)
  if (m.status !== 'publicado') throw new Error('O ciclo selecionado não está publicado.')
  if (m.linhas === 0) throw new Error('Nenhuma linha de meta publicada para este mês.')
  if (m.meta_diretoria != null && Math.abs(cent(m.total) - cent(m.meta_diretoria)) > 0.01) {
    throw new Error(`Soma das linhas (${cent(m.total)}) não bate com a meta do ciclo (${cent(m.meta_diretoria)}).`)
  }

  // Aba 1: Promotores Repositores
  const cab = [
    'Sup', 'Supervisor', 'Promo', 'Promotor',
    'Linha Branca - Media 3M', 'Linha Branca - Troca 3M', 'Linha Especial - Media 3M',
    'Linha Especial - Troca 3M', 'Total Media 3M', 'Perfil', 'Meta Branco', '% Aumento',
    'Meta Especial', '% Aumento', 'Meta Total', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb',
    'Total', 'Visitas TOTAL MÊS',
  ]
  const somaB = cent(m.promotores.reduce((s, p) => s + cent(p.branca), 0))
  const somaE = cent(m.promotores.reduce((s, p) => s + cent(p.especial), 0))
  const aba1: (string | number | null)[][] = [
    [null, null, null, null, null, null, null, null, null, null, 'Meta Branco', null, 'Meta Especial', null, 'Meta Total'],
    ['Totais (só promotores)', null, null, null, null, null, null, null, null, null, somaB, null, somaE, null, cent(somaB + somaE)],
    cab,
    ...m.promotores.map((p) => {
      const b = cent(p.branca)
      const e = cent(p.especial)
      return [
        Number(p.sup) || p.sup, p.sup_nome, Number(p.pro) || p.pro, p.pro_nome,
        null, null, null, null, null, null, b, null, e, null, cent(b + e),
        null, null, null, null, null, null, null, null,
      ]
    }),
  ]

  // Aba 2: Resumo Supervisão
  const sups = new Map<string, string>()
  for (const p of m.promotores) sups.set(p.sup, p.sup_nome)
  for (const s of m.sem_promotor) sups.set(s.sup, s.sup_nome)
  const aba2: (string | number)[][] = [
    ['Sup', 'Supervisor', 'Promotores: Meta Branco', 'Promotores: Meta Especial', 'Promotores: Meta Total', 'Meta Clientes sem Promotor', 'Meta Total do Supervisor'],
  ]
  for (const [s, nome] of [...sups.entries()].sort((a, b) => a[1].localeCompare(b[1]))) {
    const doSup = m.promotores.filter((p) => p.sup === s)
    const pb = cent(doSup.reduce((t, p) => t + cent(p.branca), 0))
    const pe = cent(doSup.reduce((t, p) => t + cent(p.especial), 0))
    const sb = cent(m.sem_promotor.filter((c) => c.sup === s).reduce((t, c) => t + cent(c.branca + c.especial), 0))
    aba2.push([Number(s) || s, nome, pb, pe, cent(pb + pe), sb, cent(pb + pe + sb)])
  }

  // Aba 3: Clientes sem Promotor
  const aba3: (string | number)[][] = [
    ['Cod Cliente', 'Cliente', 'Sup', 'Supervisor', 'Meta Branco', 'Meta Especial', 'Meta Total'],
    ...m.sem_promotor.map((c) => {
      const b = cent(c.branca)
      const e = cent(c.especial)
      return [Number(c.cliente) || c.cliente, c.nome, Number(c.sup) || c.sup, c.sup_nome, b, e, cent(b + e)]
    }),
  ]

  // Aba 4: KeyAccounts (vazia, por decisão)
  const aba4 = [[
    'Key Account', 'Rede', 'Linha Branca - Media 3M', 'Linha Branca - Troca 3M',
    'Linha Especial - Media 3M', 'Linha Especial - Troca 3M', 'Total Media 3M',
    'Meta Branco', '% Aumento', 'Meta Especial', '% Aumento', 'Meta Total',
  ]]

  // Aba 5: Controles
  const somaProm = cent(m.promotores.reduce((s, p) => s + cent(p.branca + p.especial), 0))
  const somaSem = cent(m.sem_promotor.reduce((s, c) => s + cent(c.branca + c.especial), 0))
  const meta = m.meta_diretoria ?? m.total
  const aba5: (string | number)[][] = [
    ['Controle', 'Planilha', 'Esperado', 'Diferença'],
    ['Meta total do ciclo (promotores + sem promotor)', cent(m.total), cent(meta), cent(m.total - meta)],
    ['Meta dos promotores', somaProm, '', ''],
    ['Meta sem promotor (fica no supervisor)', somaSem, '', ''],
    ['Linha Branca + Linha Especial = total', cent(m.branca + m.especial), cent(m.total), cent(m.branca + m.especial - m.total)],
    ['Promotores com meta', m.promotores.length, '', ''],
    ['Supervisores', sups.size, '', ''],
    ['Fonte', `vw_meta_linha_vigente, referencia_ciclo ${mes}, ciclo publicado`, '', ''],
  ]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba1), 'Promotores Repositores')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba2), 'Resumo Supervisão')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba3), 'Clientes sem Promotor')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba4), 'KeyAccounts')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aba5), 'Controles')

  const [ano, mm] = mes.split('-')
  const nomeArquivo = `Meta_${MESES[Number(mm) - 1]}-${ano}_publicada.xlsx`
  XLSX.writeFile(wb, nomeArquivo)
  return { arquivo: nomeArquivo, linhas: m.linhas }
}
