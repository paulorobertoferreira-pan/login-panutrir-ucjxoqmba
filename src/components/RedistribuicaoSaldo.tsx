import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { centavos } from '@/lib/redistribuicao'
import { buscarTodasParalelo, carregarCatalogo } from '@/lib/catalogo'
import { BuscaOpcoes, type OpcaoBusca } from '@/components/BuscaPromotor'

type Catalogo = { lojas: Record<string, string>; produtos: Record<string, string> }
type Tipo = 'supervisor' | 'promotor' | 'loja' | 'produto' | 'rede'
type Unidade = {
  tipo: Tipo
  supervisor?: string | null
  promotor?: string | null
  cliente?: string
  sku?: string
  rede?: string
}
type Movimento = { tipo: 'retirada' | 'destino'; unidade: Unidade; valor: string }
type Linha = {
  meta_linha_id: string
  cliente: string
  sku: string
  supervisor: string | null
  promotor: string | null
  meta_final: number
}
type Rede = { cliente_codigo: string; rede: string; uf: string }
type Loja = { codigo: string; nome: string }
type Produto = { codigo: string; nome: string }
type Props = {
  aberto: boolean
  mes: string
  habilitado: boolean
  salvando: boolean
  erro: string
  onFechar: () => void
  onSalvar: (movimentos: unknown[], motivo: string) => Promise<void>
  supabase: any
  nomeResp: (codigo: string | null | undefined) => string
}

const vazio: Unidade = { tipo: 'supervisor', supervisor: null }
const brl = (centavos: number | bigint) =>
  (Number(centavos) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function RedistribuicaoSaldo({
  aberto,
  mes,
  habilitado,
  salvando,
  erro,
  onFechar,
  onSalvar,
  supabase,
  nomeResp,
}: Props) {
  const [movimentos, setMovimentos] = useState<Movimento[]>([])
  const [tipo, setTipo] = useState<Tipo>('supervisor')
  const [unidade, setUnidade] = useState<Unidade>(vazio)
  const [valor, setValor] = useState('')
  const [motivo, setMotivo] = useState('')
  const [erroLocal, setErroLocal] = useState('')
  const [redes, setRedes] = useState<Rede[]>([])
  const [supervisores, setSupervisores] = useState<string[]>([])
  const [promotores, setPromotores] = useState<{ supervisor: string | null; promotor: string }[]>(
    [],
  )
  const [lojas, setLojas] = useState<Loja[]>([])
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [carregando, setCarregando] = useState(false)
  const [catalogo, setCatalogo] = useState<Catalogo>({ lojas: {}, produtos: {} })
  const redesDisponiveis = useMemo(
    () =>
      [
        ...new Set(
          redes
            .map((r) => r.rede)
            .filter((r) => r && !['CLIENTES', 'AVULSO', 'SEM REDE'].includes(r.toUpperCase())),
        ),
      ].sort(),
    [redes],
  )
  const nomeLoja = (codigo?: string | null) => (codigo ? (catalogo.lojas[codigo] ?? codigo) : '—')
  const nomeProduto = (codigo?: string | null) =>
    codigo ? (catalogo.produtos[codigo] ?? codigo) : '—'

  // Opções pesquisáveis: mesmo padrão do BuscaPromotor da /consulta —
  // filtra por nome ou código, ignorando acentos e maiúsculas.
  const supervisoresOpcoes: OpcaoBusca[] = useMemo(
    () =>
      supervisores.map((s) => ({
        valor: s,
        rotulo: nomeResp(s),
        busca: `${nomeResp(s)} ${s}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [supervisores, catalogo],
  )
  const promotoresOpcoes: OpcaoBusca[] = useMemo(
    () =>
      promotores.map((p) => ({
        valor: `${p.supervisor}|${p.promotor}`,
        rotulo: `${nomeResp(p.promotor)} · ${nomeResp(p.supervisor)}`,
        busca: `${nomeResp(p.promotor)} ${p.promotor} ${nomeResp(p.supervisor)} ${p.supervisor ?? ''}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [promotores, catalogo],
  )
  const lojasOpcoes: OpcaoBusca[] = useMemo(
    () =>
      lojas.map((l) => ({
        valor: l.codigo,
        rotulo: `${l.nome} (${l.codigo})`,
        busca: `${l.nome} ${l.codigo}`,
      })),
    [lojas],
  )
  const produtosOpcoes: OpcaoBusca[] = useMemo(
    () =>
      produtos.map((p) => ({
        valor: p.codigo,
        rotulo: `${p.nome} (${p.codigo})`,
        busca: `${p.nome} ${p.codigo}`,
      })),
    [produtos],
  )
  const redesOpcoes: OpcaoBusca[] = useMemo(
    () => redesDisponiveis.map((r) => ({ valor: r, rotulo: r, busca: r })),
    [redesDisponiveis],
  )
  const lojaSelecionada = lojasOpcoes.find((o) => o.valor === unidade.cliente)
  const produtoSelecionado = produtosOpcoes.find((o) => o.valor === unidade.sku)
  const redeSelecionada = redesOpcoes.find((o) => o.valor === unidade.rede)
  const supervisorSelecionado = supervisoresOpcoes.find((o) => o.valor === unidade.supervisor)
  const promotorSelecionado = promotoresOpcoes.find(
    (o) => o.valor === `${unidade.supervisor}|${unidade.promotor}`,
  )

  useEffect(() => {
    if (!aberto) return
    setMovimentos([])
    setValor('')
    setMotivo('')
    setErroLocal('')
    setTipo('supervisor')
    setUnidade(vazio)
  }, [aberto, mes])

  useEffect(() => {
    if (!aberto || !habilitado) return
    let ativo = true
    setCarregando(true)
    ;(async () => {
      try {
        // Uma única rodada de rede por abertura: linhas vigentes e catálogo de
        // nomes (este, cacheado por sessão) em paralelo, sem paginação manual.
        const [ls, rs, cat] = await Promise.all([
          buscarTodasParalelo(
            supabase,
            'vw_meta_linha_vigente',
            'cliente,sku,supervisor,promotor',
            'cliente',
            (q: any) => q.eq('referencia_ciclo', mes).gt('meta_final', 0),
          ),
          buscarTodasParalelo(
            supabase,
            'cliente_rede_fonte',
            'cliente_codigo,rede,uf',
            'cliente_codigo',
          ),
          carregarCatalogo(supabase).catch(() => ({ lojas: {}, produtos: {} })),
        ])
        if (!ativo) return
        setRedes(rs as Rede[])
        setCatalogo(cat)
        const mapaLojas: Loja[] = []
        for (const l of ls as Linha[])
          if (l.cliente && !mapaLojas.some((x) => x.codigo === l.cliente))
            mapaLojas.push({ codigo: l.cliente, nome: cat.lojas[l.cliente] ?? l.cliente })
        mapaLojas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
        setLojas(mapaLojas)
        const mapaProdutos: Produto[] = []
        for (const l of ls as Linha[])
          if (l.sku && !mapaProdutos.some((x) => x.codigo === l.sku))
            mapaProdutos.push({ codigo: l.sku, nome: cat.produtos[l.sku] ?? l.sku })
        mapaProdutos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
        setProdutos(mapaProdutos)
        setSupervisores(
          [...new Set(ls.map((l: Linha) => l.supervisor).filter(Boolean) as string[])].sort(),
        )
        const mapaPromotores: { supervisor: string | null; promotor: string }[] = []
        for (const l of ls as Linha[])
          if (
            l.promotor &&
            !mapaPromotores.some((x) => x.supervisor === l.supervisor && x.promotor === l.promotor)
          )
            mapaPromotores.push({ supervisor: l.supervisor, promotor: l.promotor })
        mapaPromotores.sort((a, b) => a.promotor.localeCompare(b.promotor))
        setPromotores(mapaPromotores)
        setCarregando(false)
      } catch (e) {
        if (ativo) {
          setErroLocal(e instanceof Error ? e.message : 'Não foi possível carregar as unidades.')
          setCarregando(false)
        }
      }
    })()
    return () => {
      ativo = false
    }
  }, [aberto, mes, habilitado, supabase])

  const totalRetirado = movimentos
    .filter((m) => m.tipo === 'retirada')
    .reduce((s, m) => s + centavos(m.valor), 0n)
  const totalDestino = movimentos
    .filter((m) => m.tipo === 'destino')
    .reduce((s, m) => s + centavos(m.valor), 0n)
  const saldo = totalRetirado - totalDestino

  function escolherTipo(t: Tipo) {
    setTipo(t)
    setUnidade(
      t === 'rede'
        ? { tipo: t, rede: '' }
        : t === 'supervisor'
          ? { tipo: t, supervisor: null }
          : t === 'promotor'
            ? { tipo: t, supervisor: null, promotor: '' }
            : t === 'loja'
              ? { tipo: t, cliente: '' }
              : { tipo: t, sku: '' },
    )
  }
  function campo(valor: string, chave: keyof Unidade) {
    setUnidade((u) => ({ ...u, [chave]: valor }))
  }
  function adicionar(tipoMovimento: Movimento['tipo']) {
    setErroLocal('')
    try {
      const valorCent = centavos(valor)
      if (valorCent <= 0n) throw new Error('Informe um valor positivo.')
      if (tipoMovimento === 'destino' && valorCent > saldo)
        throw new Error('O destino não pode receber mais que o saldo disponível.')
      const u = { ...unidade }
      if (u.tipo === 'supervisor' && !u.supervisor) throw new Error('Selecione o supervisor.')
      if (u.tipo === 'promotor' && (!u.promotor || !u.supervisor))
        throw new Error('Selecione promotor e supervisor.')
      if (u.tipo === 'loja' && !u.cliente) throw new Error('Selecione a loja.')
      if (u.tipo === 'produto' && !u.sku) throw new Error('Selecione o produto.')
      if (u.tipo === 'rede' && !u.rede) throw new Error('Selecione a rede.')
      if (
        movimentos.some(
          (m) => m.tipo !== tipoMovimento && JSON.stringify(m.unidade) === JSON.stringify(u),
        )
      )
        throw new Error('Origem e destino não podem ser a mesma unidade.')
      setMovimentos((ms) => [
        ...ms,
        { tipo: tipoMovimento, unidade: u, valor: (Number(valorCent) / 100).toFixed(2) },
      ])
      setValor('')
    } catch (e) {
      setErroLocal(e instanceof Error ? e.message : 'Movimento inválido.')
    }
  }
  function remover(i: number) {
    setMovimentos((ms) => ms.filter((_, j) => j !== i))
  }
  function adicionarDestinoComValor(valorEmCentavos: bigint) {
    setErroLocal('')
    try {
      const u = { ...unidade }
      if (valorEmCentavos <= 0n) throw new Error('Não há saldo para realocar.')
      if (u.tipo === 'rede' && !u.rede) throw new Error('Selecione a rede.')
      if (u.tipo === 'produto' && !u.sku) throw new Error('Selecione o produto.')
      if (
        movimentos.some(
          (m) => m.tipo === 'retirada' && JSON.stringify(m.unidade) === JSON.stringify(u),
        )
      )
        throw new Error('Origem e destino não podem ser a mesma unidade.')
      setMovimentos((ms) => [
        ...ms,
        { tipo: 'destino', unidade: u, valor: (Number(valorEmCentavos) / 100).toFixed(2) },
      ])
      setValor('')
    } catch (e) {
      setErroLocal(e instanceof Error ? e.message : 'Destino inválido.')
    }
  }
  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    setErroLocal('')
    if (saldo !== 0n) {
      setErroLocal('Realoque todo o saldo antes de salvar.')
      return
    }
    if (
      !movimentos.some((m) => m.tipo === 'retirada') ||
      !movimentos.some((m) => m.tipo === 'destino')
    ) {
      setErroLocal('Inclua pelo menos uma retirada e uma realocação.')
      return
    }
    if (!motivo.trim()) {
      setErroLocal('Informe o motivo.')
      return
    }
    try {
      await onSalvar(movimentos, motivo.trim())
    } catch (e) {
      setErroLocal(e instanceof Error ? e.message : 'Não foi possível salvar.')
    }
  }

  const textoUnidade = (u: Unidade) => {
    if (u.tipo === 'rede') return `Rede ${u.rede ?? ''}`
    if (u.tipo === 'supervisor') return `Supervisor ${nomeResp(u.supervisor)}`
    if (u.tipo === 'promotor') return `Promotor ${nomeResp(u.promotor)} · ${nomeResp(u.supervisor)}`
    if (u.tipo === 'loja') return `Loja ${nomeLoja(u.cliente)}`
    return `Produto ${nomeProduto(u.sku)}${u.cliente ? ` · loja ${nomeLoja(u.cliente)}` : ' · todas as lojas'}`
  }

  return (
    <Dialog
      open={aberto}
      onOpenChange={(aberto) => {
        if (!aberto && !salvando) onFechar()
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogTitle>Redistribuir meta — saldo provisório</DialogTitle>
        <DialogDescription>
          Retire de supervisores, promotores, lojas ou produtos. O valor fica como saldo até você
          escolher o destino. Só é possível salvar quando o saldo estiver zerado.
        </DialogDescription>
        {!habilitado ? (
          <p>Este ciclo não está habilitado para ajuste imediato.</p>
        ) : carregando ? (
          <p>Carregando unidades…</p>
        ) : (
          <>
            <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
              <label>
                Unidade
                <select
                  className="block w-full rounded border p-2"
                  value={tipo}
                  onChange={(e) => escolherTipo(e.target.value as Tipo)}
                  disabled={salvando}
                >
                  <option value="supervisor">Supervisor</option>
                  <option value="promotor">Promotor</option>
                  <option value="loja">Loja</option>
                  <option value="produto">Produto</option>
                  <option value="rede">Rede</option>
                </select>
              </label>
              {tipo === 'supervisor' && (
                <label>
                  Supervisor
                  <BuscaOpcoes
                    id="busca-supervisor"
                    opcoes={supervisoresOpcoes}
                    valor={unidade.supervisor ?? ''}
                    onChange={(v) => campo(v, 'supervisor')}
                    disabled={salvando}
                    placeholder="Buscar supervisor por nome ou código"
                    mensagemVazia="Nenhum supervisor encontrado."
                  />
                </label>
              )}
              {tipo === 'promotor' && (
                <label>
                  Promotor
                  <BuscaOpcoes
                    id="busca-promotor"
                    opcoes={promotoresOpcoes}
                    valor={unidade.promotor ? `${unidade.supervisor}|${unidade.promotor}` : ''}
                    onChange={(v) => {
                      const [s, p] = v.split('|')
                      setUnidade({ tipo: 'promotor', supervisor: s, promotor: p })
                    }}
                    disabled={salvando}
                  />
                </label>
              )}
              {tipo === 'loja' && (
                <label>
                  Loja
                  <BuscaOpcoes
                    id="busca-loja"
                    opcoes={lojasOpcoes}
                    valor={unidade.cliente ?? ''}
                    onChange={(v) => campo(v, 'cliente')}
                    disabled={salvando}
                    placeholder="Buscar loja por nome ou código"
                    mensagemVazia="Nenhuma loja encontrada."
                  />
                </label>
              )}
              {tipo === 'produto' && (
                <>
                  <label>
                    Produto
                    <BuscaOpcoes
                      id="busca-produto"
                      opcoes={produtosOpcoes}
                      valor={unidade.sku ?? ''}
                      onChange={(v) => campo(v, 'sku')}
                      disabled={salvando}
                      placeholder="Buscar produto por nome ou código"
                      mensagemVazia="Nenhum produto encontrado."
                    />
                  </label>
                  <label>
                    Loja (opcional; vazio = todas)
                    <BuscaOpcoes
                      id="busca-loja-produto"
                      opcoes={lojasOpcoes}
                      valor={unidade.cliente ?? ''}
                      onChange={(v) => campo(v, 'cliente')}
                      disabled={salvando}
                      placeholder="Buscar loja por nome ou código"
                      mensagemVazia="Nenhuma loja encontrada."
                    />
                  </label>
                </>
              )}
              {tipo === 'rede' && (
                <label>
                  Rede
                  <BuscaOpcoes
                    id="busca-rede"
                    opcoes={redesOpcoes}
                    valor={unidade.rede ?? ''}
                    onChange={(v) => campo(v, 'rede')}
                    disabled={salvando}
                    placeholder="Buscar rede por nome"
                    mensagemVazia="Nenhuma rede encontrada."
                  />
                </label>
              )}
              <label>
                Valor (R$)
                <Input
                  inputMode="decimal"
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                  placeholder="Ex.: 1000,00"
                  disabled={salvando}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded border px-3 py-2"
                onClick={() => adicionar('retirada')}
                disabled={salvando}
              >
                Retirar para o saldo
              </button>
              <button
                type="button"
                className="rounded border px-3 py-2"
                onClick={() => adicionar('destino')}
                disabled={salvando || saldo <= 0n}
              >
                Realocar saldo
              </button>
              {tipo === 'rede' && (
                <button
                  type="button"
                  className="rounded border px-3 py-2"
                  onClick={() => adicionarDestinoComValor(saldo)}
                  disabled={salvando || saldo <= 0n}
                >
                  Alocar todo o saldo nesta rede
                </button>
              )}
              {tipo === 'produto' && (
                <button
                  type="button"
                  className="rounded border px-3 py-2"
                  onClick={() => adicionarDestinoComValor(saldo)}
                  disabled={salvando || saldo <= 0n}
                >
                  Distribuir todo o saldo neste produto
                </button>
              )}
            </div>
            <div
              className={`rounded-lg p-3 text-sm font-semibold ${saldo === 0n ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}
            >
              Saldo provisório: {brl(saldo)} · Retirado: {brl(totalRetirado)} · Realocado:{' '}
              {brl(totalDestino)}
            </div>
            {movimentos.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-y-auto rounded border p-3 text-sm">
                {movimentos.map((m, i) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span>
                      {m.tipo === 'retirada' ? '−' : '+'} {brl(Number(centavos(m.valor)))} ·{' '}
                      {textoUnidade(m.unidade)}
                    </span>
                    <button
                      type="button"
                      className="text-red-700"
                      onClick={() => remover(i)}
                      disabled={salvando}
                    >
                      Remover
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={salvar} className="space-y-3">
              <label className="block">
                Motivo
                <Input
                  required
                  maxLength={500}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  disabled={salvando}
                />
              </label>
              {(erroLocal || erro) && (
                <p role="alert" className="text-sm text-red-700">
                  {erroLocal || erro}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="rounded-lg border px-3 py-2"
                  onClick={onFechar}
                  disabled={salvando}
                >
                  Cancelar
                </button>
                <button
                  className="rounded-lg bg-[#745322] px-3 py-2 text-white disabled:opacity-50"
                  disabled={salvando || saldo !== 0n || !movimentos.length || !motivo.trim()}
                >
                  {salvando ? 'Salvando…' : 'Salvar redistribuição'}
                </button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
