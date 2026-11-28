import { useEffect, useMemo, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'

// Opção pesquisável: valor guardado no formulário, texto exibido e texto usado na busca
export type OpcaoBusca = { valor: string; rotulo: string; busca: string }
export type OpcaoPromotor = OpcaoBusca

const semAcento = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

type PropsBusca = {
  id: string
  opcoes: OpcaoBusca[]
  valor: string
  onChange: (valor: string) => void
  disabled?: boolean
  placeholder?: string
  mensagemVazia?: string
}

// Campo de busca com lista filtrada por nome ou código (ignora acentos e maiúsculas).
// Substitui o select nativo quando a lista é longa (promotores, lojas, produtos, redes).
export function BuscaOpcoes({
  id,
  opcoes,
  valor,
  onChange,
  disabled,
  placeholder = 'Digite para buscar…',
  mensagemVazia = 'Nenhuma opção encontrada.',
}: PropsBusca) {
  const [texto, setTexto] = useState('')
  const [aberto, setAberto] = useState(false)
  const [indice, setIndice] = useState(-1)
  const campoRef = useRef<HTMLInputElement | null>(null)
  const termo = semAcento(texto.trim())
  const filtradas = useMemo(
    () => opcoes.filter((o) => !termo || semAcento(o.busca).includes(termo)),
    [opcoes, termo],
  )

  // Reflete no campo o valor escolhido pelo formulário (e limpa quando o formulário reseta,
  // exceto enquanto o usuário está digitando — a limpeza por digitação fica no onChange)
  useEffect(() => {
    if (valor) {
      const o = opcoes.find((op) => op.valor === valor)
      if (o) setTexto(o.rotulo)
    } else if (document.activeElement !== campoRef.current) {
      setTexto('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor])

  function selecionar(o: OpcaoBusca) {
    onChange(o.valor)
    setTexto(o.rotulo)
    setAberto(false)
    setIndice(-1)
  }

  return (
    <div className="relative">
      <Input
        ref={campoRef}
        id={id}
        role="combobox"
        aria-expanded={aberto}
        aria-controls={`${id}-lista`}
        aria-autocomplete="list"
        aria-activedescendant={aberto && indice >= 0 ? `${id}-opcao-${indice}` : undefined}
        autoComplete="off"
        placeholder={placeholder}
        value={texto}
        disabled={disabled}
        onFocus={() => setAberto(true)}
        onBlur={() => setAberto(false)}
        onChange={(e) => {
          setTexto(e.target.value)
          setAberto(true)
          // Digitar de novo desfaz a escolha anterior até uma nova opção ser selecionada
          if (valor) onChange('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && aberto) {
            setAberto(false)
            setIndice(-1)
            return
          }
          if (!aberto || !filtradas.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIndice((i) => Math.min(i + 1, filtradas.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIndice((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter') {
            if (indice >= 0 && filtradas[indice]) {
              e.preventDefault()
              selecionar(filtradas[indice])
            }
          }
        }}
      />
      {aberto && !disabled && (
        <div
          id={`${id}-lista`}
          role="listbox"
          aria-label={placeholder}
          className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded border bg-white text-sm shadow-md"
        >
          {filtradas.length === 0 && <p className="p-2 text-[#7A6A5A]">{mensagemVazia}</p>}
          {filtradas.map((o, i) => (
            <button
              key={o.valor}
              id={`${id}-opcao-${i}`}
              type="button"
              role="option"
              aria-selected={o.valor === valor}
              ref={i === indice ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              // Evita que o campo perca o foco antes da escolha ser registrada
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setIndice(i)}
              onClick={() => selecionar(o)}
              className={`block w-full px-3 py-2 text-left hover:bg-[#FAF6EF] ${
                i === indice ? 'bg-[#FAF6EF]' : ''
              } ${o.valor === valor ? 'font-semibold' : ''}`}
            >
              {o.rotulo}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Alias de compatibilidade: busca de promotor (promotor · supervisor) com os textos originais
export function BuscaPromotor(props: Omit<PropsBusca, 'placeholder' | 'mensagemVazia'>) {
  return (
    <BuscaOpcoes
      {...props}
      placeholder="Buscar por nome ou código do promotor"
      mensagemVazia="Nenhum promotor encontrado."
    />
  )
}
