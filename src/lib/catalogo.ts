// Catálogo de nomes (lojas e produtos) com cache por sessão do navegador,
// e busca paginada em paralelo para tabelas grandes.

type Catalogo = {
  lojas: Record<string, string>
  produtos: Record<string, string>
}

let cacheCatalogo: Catalogo | null = null
let promessaCatalogo: Promise<Catalogo> | null = null

// Busca uma tabela inteira, mas em vez de paginar sequencialmente (30+ idas e
// voltas em tabelas grandes), descobre o total com count e baixa as páginas
// restantes em paralelo — duas ondas de rede no lugar de trinta.
export async function buscarTodasParalelo(
  supabase: any,
  tabela: string,
  colunas: string,
  ordem: string,
  filtro?: (q: any) => any,
) {
  let primeira = supabase.from(tabela).select(colunas, { count: 'exact' }).order(ordem)
  if (filtro) primeira = filtro(primeira)
  const { data, error, count } = await primeira.range(0, 999)
  if (error) throw error
  const primeiraPagina = data ?? []
  const total = count ?? primeiraPagina.length
  const paginasRestantes = Math.ceil(total / 1000) - 1
  if (paginasRestantes < 1) return primeiraPagina
  const resto = await Promise.all(
    Array.from({ length: paginasRestantes }, (_, i) => {
      const inicio = (i + 1) * 1000
      let consulta = supabase.from(tabela).select(colunas).order(ordem)
      if (filtro) consulta = filtro(consulta)
      return consulta
        .range(inicio, inicio + 999)
        .then(
          (r: { data: Record<string, unknown>[] | null; error: { message: string } | null }) => {
            if (r.error) throw r.error
            return r.data ?? []
          },
        )
    }),
  )
  return [...primeiraPagina, ...resto.flat()]
}

async function buscarMapaNomes(
  supabase: any,
  tabela: string,
  colCodigo: string,
  colNome: string,
): Promise<Record<string, string>> {
  const linhas = (await buscarTodasParalelo(
    supabase,
    tabela,
    `${colCodigo},${colNome}`,
    colCodigo,
  )) as Array<Record<string, string | null>>
  const mapa: Record<string, string> = {}
  for (const l of linhas) {
    const codigo = l[colCodigo]
    const nome = l[colNome]
    if (codigo && nome) mapa[codigo] = nome
  }
  return mapa
}

// Nomes de lojas (catalog_clientes) e produtos (catalog_produtos), lidos uma
// única vez por sessão. Se algum código não tiver nome, o chamador exibe o
// código como fallback.
export function carregarCatalogo(supabase: any): Promise<Catalogo> {
  if (cacheCatalogo) return Promise.resolve(cacheCatalogo)
  if (!promessaCatalogo) {
    promessaCatalogo = (async () => {
      const [lojas, produtos] = await Promise.all([
        buscarMapaNomes(supabase, 'catalog_clientes', 'cliente_codigo', 'cliente_nome'),
        buscarMapaNomes(supabase, 'catalog_produtos', 'produto_codigo', 'produto_nome'),
      ])
      cacheCatalogo = { lojas, produtos }
      return cacheCatalogo
    })().catch((e) => {
      promessaCatalogo = null
      throw e
    })
  }
  return promessaCatalogo
}
