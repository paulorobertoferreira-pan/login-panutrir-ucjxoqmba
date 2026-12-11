import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/use-auth'
import { supabase } from '@/lib/supabase/client'

interface Linha {
  rede: string
  uf: string
  kas: string[]
  ka_codigo?: string
  original: number | null
  gap: number | null
  final: number | null
}
interface Consulta {
  mes: string | null
  total: number
  situacoes: Record<string, number>
  linhas: Linha[]
}
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = (v: number) => moeda.format(v)
const categorias = [
  ['atribuida', 'Atribuída a K.A.'],
  ['sem_ka', 'Sem K.A. informado'],
  ['sem_correspondencia', 'Sem correspondência de código'],
]

export default function MetasKA() {
  const { user, loading } = useAuth()
  const [dados, setDados] = useState<Consulta | null>(null)
  const [erro, setErro] = useState('')
  const [ka, setKa] = useState('')
  const [uf, setUf] = useState('')
  const id = user?.id
  useEffect(() => {
    if (!id) return
    let ativo = true
    setDados(null)
    setErro('')
    const db = supabase as unknown as {
      rpc: (fn: string) => PromiseLike<{ data: Consulta | null; error: { code: string } | null }>
    }
    const carregar = async () => {
      try {
        const { data, error } = await db.rpc('consultar_metas_ka')
        if (!ativo) return
        if (error?.code === '42501') setErro('A consulta exige acesso à carteira Empresa.')
        else if (error || !data)
          setErro('Não foi possível carregar as metas K.A. Tente novamente em instantes.')
        else setDados(data)
      } catch {
        if (ativo) setErro('Não foi possível conectar ao banco de metas.')
      }
    }
    void carregar()
    return () => {
      ativo = false
    }
  }, [id])
  if (loading)
    return (
      <p className="p-8" role="status">
        Carregando…
      </p>
    )
  if (!user) return <Navigate to="/" replace />

  const linhas = dados?.linhas ?? []
  const kas = [...new Set(linhas.flatMap((l) => l.kas))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const ufs = [...new Set(linhas.map((l) => l.uf))].sort()
  const visiveis = linhas.filter((l) => (!ka || l.kas.includes(ka)) && (!uf || l.uf === uf))
  const somar = (campo: 'original' | 'gap' | 'final') =>
    visiveis.reduce((s, l) => s + Math.round((l[campo] ?? 0) * 100), 0) / 100
  return (
    <div className="min-h-screen bg-[#FAF6EF] text-[#2C1E12]">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 text-sm font-semibold hover:underline"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Voltar ao painel
        </Link>
        <header>
          <h1 className="font-serif text-3xl font-bold">Metas K.A</h1>
          <p className="mt-1 text-sm text-[#5E4935]">
            Metas vigentes por rede e estado. Meta Original + GAP vigente = Meta Final. Não
            recalcula o ciclo.
          </p>
        </header>
        {erro && (
          <p
            role="alert"
            className="rounded-xl border border-[#E5D9C8] bg-white p-4 text-[#982D29]"
          >
            {erro}
          </p>
        )}
        {!erro && !dados && <p role="status">Carregando metas…</p>}
        {dados && !dados.mes && <p>Nenhum ciclo publicado.</p>}
        {dados?.mes && (
          <>
            <section
              className="rounded-xl border border-[#E5D9C8] bg-white p-4"
              aria-label="Cobertura do ciclo"
            >
              <h2 className="font-semibold">
                Cobertura do ciclo {dados.mes.split('-').reverse().join('/')} · {brl(dados.total)}
              </h2>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {categorias.map(([chave, rotulo]) => (
                  <div key={chave}>
                    <dt className="text-sm text-[#5E4935]">{rotulo}</dt>
                    <dd className="font-semibold tabular-nums">
                      {brl(dados.situacoes[chave] ?? 0)}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className="flex flex-wrap gap-4" aria-label="Filtros">
              <label className="grid gap-1 text-sm font-semibold">
                Key Account
                <select
                  className="rounded-lg border border-[#D9C8B5] bg-white p-2"
                  value={ka}
                  onChange={(e) => setKa(e.target.value)}
                >
                  <option value="">Todos os K.A.</option>
                  {kas.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Estado
                <select
                  className="rounded-lg border border-[#D9C8B5] bg-white p-2"
                  value={uf}
                  onChange={(e) => setUf(e.target.value)}
                >
                  <option value="">Todos os estados</option>
                  {ufs.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </label>
            </section>
            <dl aria-label="Totais atribuídos na seleção" className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ['Meta Original', 'original'],
                  ['GAP vigente', 'gap'],
                  ['Meta Final', 'final'],
                ] as const
              ).map(([rotulo, campo]) => (
                <div key={campo} className="rounded-xl border border-[#E5D9C8] bg-white p-4">
                  <dt className="text-sm text-[#5E4935]">{rotulo} · seleção</dt>
                  <dd className="text-xl font-bold tabular-nums">{brl(somar(campo))}</dd>
                </div>
              ))}
            </dl>
            <div className="overflow-x-auto rounded-xl border border-[#E5D9C8] bg-white">
              <table className="w-full whitespace-nowrap text-left text-sm">
                <caption className="px-4 py-3 text-left">
                  {visiveis.length} combinações de K.A., rede e estado
                </caption>
                <thead className="bg-[#F5EADC]">
                  <tr>
                    {['K.A.', 'UF', 'Rede', 'Meta Original', 'GAP vigente', 'Meta Final'].map(
                      (x) => (
                        <th key={x} scope="col" className="px-4 py-3">
                          {x}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE5D9]">
                  {visiveis.map((l) => (
                    <tr key={JSON.stringify([l.ka_codigo ?? l.kas.join('/'), l.uf, l.rede])}>
                      <td className="px-4 py-3 font-medium">{l.kas.join(' / ')}</td>
                      <td className="px-4 py-3">{l.uf}</td>
                      <td className="px-4 py-3">{l.rede}</td>
                      {l.kas.length > 1 ? (
                        <td colSpan={3} className="px-4 py-3 text-[#755016]">
                          Carteira compartilhada · atribuição pendente
                        </td>
                      ) : l.final === null ? (
                        <td colSpan={3} className="px-4 py-3 text-[#5E4935]">
                          Sem correspondência na fonte do ciclo
                        </td>
                      ) : (
                        <>
                          <td className="px-4 py-3 tabular-nums">{brl(l.original ?? 0)}</td>
                          <td className="px-4 py-3 tabular-nums">{brl(l.gap ?? 0)}</td>
                          <td className="px-4 py-3 font-bold tabular-nums">{brl(l.final)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                  {!visiveis.length && (
                    <tr>
                      <td colSpan={6} className="p-4">
                        Nenhuma rede para os filtros selecionados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-[#5E4935]">
              O K.A. vem do cadastro SAP por loja. Cada responsável recebe a soma das metas das suas
              lojas por rede e estado, sem rateio. Metas sem vínculo ficam na cobertura do ciclo.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
