import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  CheckCircle2,
} from 'lucide-react'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase/client'

/* Estrutura comercial (lista do SAP) — opção B, aprovada em 02/12/2026.
   · Atualiza só os clientes cujo supervisor ou promotor mudou.
   · Vale só para o próximo ciclo: a vigência antiga termina no dia 1 do ciclo e a nova começa nele.
   · Cardcode sem par único na ponte fica como pendência e não é gravado.
   · Ler e conferir não grava nada. A gravação só acontece no botão "Aplicar", com motivo.
 */

const COLUNAS = ['cardcode', 'cliente', 'cod_supervisor', 'cod_vendedor'] as const

interface Mudanca {
  cardcode: string
  codcli: string
  cliente: string
  sup_atual: string | null
  sup_novo: string | null
  prom_atual: string | null
  prom_novo: string | null
}

interface Previa {
  ciclo: string
  sap_cardcodes: number
  iguais: number
  mudou: number
  mudou_supervisor: number
  mudou_promotor: number
  sem_ponte: number
  fora_cadastro: number
  mudancas: Mudanca[]
  sem_ponte_lista: { cardcode: string; cliente: string }[]
}

interface Linha {
  cardcode: string
  cliente: string
  cod_supervisor: string | null
  cod_vendedor: string | null
}

type Rpc = <T>(
  nome: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: T | null; error: { message: string } | null }>

async function chamar<T>(nome: string, args: Record<string, unknown>): Promise<T> {
  const cliente = supabase as unknown as { rpc: Rpc }
  const { data, error } = await cliente.rpc<T>(nome, args)
  if (error) throw new Error(error.message)
  if (data == null) throw new Error(`${nome} não devolveu dados`)
  return data
}

const texto = (v: unknown): string | null => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.trunc(v)) : null
  const s = String(v).trim()
  return s === '' ? null : s
}

// Próximo mês depois do último ciclo publicado (ex.: 2026-11 -> 2026-12).
function proximoCiclo(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  const d = new Date(a, m, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(h))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const num = (v: number) => v.toLocaleString('pt-BR')

export function EstruturaComercial({ onAplicado }: { onAplicado?: () => void }) {
  const [ciclo, setCiclo] = useState<string | null>(null)
  const [lendo, setLendo] = useState(false)
  const [arquivo, setArquivo] = useState<{ nome: string; hash: string; linhas: Linha[] } | null>(
    null,
  )
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [motivo, setMotivo] = useState('Estrutura comercial SAP (opção B)')
  const [aplicando, setAplicando] = useState(false)
  const [resultado, setResultado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    supabase
      .from('ciclo_meta')
      .select('mes_referencia')
      .eq('status', 'publicado')
      .order('mes_referencia', { ascending: false })
      .limit(1)
      .then(({ data, error }) => {
        if (error) {
          setErro(error.message)
          return
        }
        const ultimo = data?.[0]?.mes_referencia
        if (ultimo) setCiclo(proximoCiclo(ultimo))
      })
  }, [])

  const lerArquivo = async (file: File) => {
    setErro(null)
    setResultado(null)
    setPrevia(null)
    setArquivo(null)
    setLendo(true)
    try {
      if (!ciclo) throw new Error('não foi possível identificar o próximo ciclo')
      const buf = await file.arrayBuffer()
      const hash = await sha256(buf.slice(0))
      const wb = XLSX.read(buf, { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        raw: true,
        defval: null,
      })
      const [cab, ...dados] = rows as unknown[][]
      const idx: Record<string, number> = {}
      ;(cab ?? []).forEach((h, i) => {
        idx[
          String(h ?? '')
            .trim()
            .toLowerCase()
        ] = i
      })
      const faltando = COLUNAS.filter((c) => !(c in idx))
      if (faltando.length) throw new Error(`colunas ausentes na lista: ${faltando.join(', ')}`)

      const linhas: Linha[] = []
      for (const r of dados) {
        const cardcode = texto(r[idx.cardcode])
        if (!cardcode) continue
        linhas.push({
          cardcode,
          cliente: texto(r[idx.cliente]) ?? '',
          cod_supervisor: texto(r[idx.cod_supervisor]),
          cod_vendedor: texto(r[idx.cod_vendedor]),
        })
      }
      if (!linhas.length) throw new Error('a lista não tem clientes')

      setArquivo({ nome: file.name, hash, linhas })
      setPrevia(
        await chamar<Previa>('previa_estrutura_comercial', { p_ciclo: ciclo, p_linhas: linhas }),
      )
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e))
    } finally {
      setLendo(false)
    }
  }

  const baixarPendencias = () => {
    if (!previa) return
    const ws = XLSX.utils.json_to_sheet(
      previa.sem_ponte_lista.map((p) => ({
        cardcode_sap: p.cardcode,
        cliente_sap: p.cliente,
        situacao: 'sem código único nas vendas de Out/26 (ou avulso 0): não gravado',
      })),
    )
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Pendências')
    XLSX.writeFile(wb, `Estrutura_${previa.ciclo}_pendencias.xlsx`)
  }

  const aplicar = async () => {
    if (!arquivo || !previa || !ciclo) return
    if (!motivo.trim()) {
      setErro('informe o motivo da atualização')
      return
    }
    const confirmado = window.confirm(
      `Aplicar a estrutura em ${ciclo}?\n\n${num(previa.mudou)} clientes serão atualizados. ` +
        `${num(previa.sem_ponte)} ficam como pendência e não são gravados.`,
    )
    if (!confirmado) return
    setAplicando(true)
    setErro(null)
    try {
      const r = await chamar<{ aplicadas: number; ciclo: string }>('aplicar_estrutura_comercial', {
        p_ciclo: ciclo,
        p_linhas: arquivo.linhas,
        p_arquivo: arquivo.nome,
        p_hash: arquivo.hash,
        p_motivo: motivo.trim(),
      })
      setResultado(
        `${num(r.aplicadas)} clientes atualizados. Vigência nova a partir de ${ciclo}-01.`,
      )
      setPrevia(null)
      setArquivo(null)
      onAplicado?.()
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e))
    } finally {
      setAplicando(false)
    }
  }

  return (
    <section className="rounded-xl border border-[#E5D9C8] bg-white p-5 space-y-4">
      <div className="space-y-1">
        <h3 className="font-serif text-lg font-bold text-[#2C1E12]">
          Estrutura comercial (lista do SAP)
        </h3>
        <p className="text-sm text-[#7A6A5A]">
          {ciclo ? (
            <>
              Vale para o próximo ciclo: <strong className="text-[#2C1E12]">{ciclo}</strong>.{' '}
            </>
          ) : (
            'Carregando o próximo ciclo… '
          )}
          Atualiza só os clientes cujo supervisor ou promotor mudou. Confira a prévia antes de
          aplicar.
        </p>
      </div>

      {resultado && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-[#E8F5E9] border border-[#2E7D32]/30 text-[#2E7D32] text-sm">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{resultado}</span>
        </div>
      )}
      {erro && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-[#FDE8E6] border border-[#C44133]/30 text-[#C44133] text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <label
        className={`flex items-center gap-3 rounded-lg border-2 border-dashed border-[#E5D9C8] p-4 hover:border-[#D99A2B]/60 transition-colors ${
          lendo || aplicando || !ciclo ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <input
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          disabled={lendo || aplicando || !ciclo}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void lerArquivo(f)
            e.target.value = ''
          }}
        />
        {lendo ? (
          <Loader2 className="w-5 h-5 text-[#D99A2B] animate-spin" />
        ) : (
          <Upload className="w-5 h-5 text-[#D99A2B]" />
        )}
        <span className="text-sm">
          {lendo ? 'Lendo e conferindo a lista…' : 'Escolha a lista de clientes do SAP (.xlsx)'}
        </span>
      </label>

      {arquivo && previa && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="w-4 h-4 text-[#D99A2B]" />
            <span className="font-semibold">{arquivo.nome}</span>
            <span className="text-[#7A6A5A]">· {num(arquivo.linhas.length)} clientes na lista</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div>
              <p className="text-xs text-[#7A6A5A] uppercase tracking-wider">Iguais</p>
              <p className="font-semibold">{num(previa.iguais)}</p>
            </div>
            <div>
              <p className="text-xs text-[#7A6A5A] uppercase tracking-wider">Mudam</p>
              <p className="font-semibold">{num(previa.mudou)}</p>
              <p className="text-xs text-[#7A6A5A]">
                supervisor {num(previa.mudou_supervisor)} · promotor {num(previa.mudou_promotor)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#7A6A5A] uppercase tracking-wider">Pendências</p>
              <p className="font-semibold">{num(previa.sem_ponte)}</p>
            </div>
            <div>
              <p className="text-xs text-[#7A6A5A] uppercase tracking-wider">Fora do cadastro</p>
              <p className="font-semibold">{num(previa.fora_cadastro)}</p>
            </div>
          </div>

          {previa.mudancas.length > 0 && (
            <div className="max-h-72 overflow-auto rounded-lg border border-[#E5D9C8]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[#FAF6EF] text-[#7A6A5A]">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Cód. cliente</th>
                    <th className="px-3 py-2 text-left font-medium">Cliente</th>
                    <th className="px-3 py-2 text-left font-medium">Supervisor (atual → novo)</th>
                    <th className="px-3 py-2 text-left font-medium">Promotor (atual → novo)</th>
                  </tr>
                </thead>
                <tbody>
                  {previa.mudancas.map((m) => (
                    <tr key={`${m.cardcode}-${m.codcli}`} className="border-t border-[#E5D9C8]">
                      <td className="px-3 py-1.5">{m.codcli}</td>
                      <td className="px-3 py-1.5">{m.cliente}</td>
                      <td className="px-3 py-1.5">
                        {m.sup_atual ?? '—'} → {m.sup_novo ?? '—'}
                      </td>
                      <td className="px-3 py-1.5">
                        {m.prom_atual ?? '—'} → {m.prom_novo ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {previa.sem_ponte > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs text-[#7A6A5A]">
              <p>
                {num(previa.sem_ponte)} clientes ficam como pendência: não têm código único nas
                vendas de Out/26 (inclui os avulsos C04500 e C04504). Não são gravados.
              </p>
              <button
                onClick={baixarPendencias}
                className="inline-flex items-center gap-1.5 self-start px-3 h-8 rounded-md border border-[#E5D9C8] bg-white text-[#2C1E12] font-semibold hover:border-[#D99A2B]/60"
              >
                <Download className="w-3.5 h-3.5" /> Baixar pendências (.xlsx)
              </button>
            </div>
          )}
          {previa.fora_cadastro > 0 && (
            <p className="text-xs text-[#C44133] flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              {num(previa.fora_cadastro)} códigos fora do cadastro: a gravação está bloqueada.
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
            <label className="flex-1 space-y-1">
              <span className="text-xs text-[#7A6A5A]">Motivo da atualização</span>
              <input
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                className="w-full h-9 rounded-md border border-[#E5D9C8] px-3 text-sm"
              />
            </label>
            <button
              onClick={() => void aplicar()}
              disabled={
                aplicando || previa.mudou === 0 || previa.fora_cadastro > 0 || !motivo.trim()
              }
              className="inline-flex items-center justify-center gap-2 px-4 h-9 rounded-lg bg-[#2C1E12] text-white text-sm font-semibold hover:bg-[#3E2C1A] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {aplicando && <Loader2 className="w-4 h-4 animate-spin" />}
              {aplicando ? 'Aplicando…' : `Aplicar em ${previa.ciclo}`}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
