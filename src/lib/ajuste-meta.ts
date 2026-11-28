import { supabase } from '@/lib/supabase/client'

export const MES_TAG_PDV = '2026-10'

export type EstadoAjuste = { habilitado: boolean; revisao?: number; motivo?: string }

type Db = {
  rpc: (
    nome: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
}

// Consulta se o ciclo está habilitado para ajuste imediato (RPC existente)
export async function consultarAjuste(
  db: Db,
  mes: string,
  args: Record<string, unknown> = {},
): Promise<EstadoAjuste> {
  const { data, error } = await db.rpc('transferir_meta_vigente', { p_mes: mes, ...args })
  if (error || !data) throw new Error(error?.message ?? 'Não foi possível consultar o ajuste.')
  return data as EstadoAjuste
}

// Salva a redistribuição de saldo (RPC existente, assinatura preservada)
export async function salvarRedistribuicaoSaldo(
  db: Db,
  mes: string,
  movimentos: unknown[],
  motivo: string,
  revisao: number,
): Promise<EstadoAjuste> {
  const { data, error } = await db.rpc('redistribuir_meta_saldo', {
    p_mes: mes,
    p_movimentos: movimentos,
    p_motivo: motivo,
    p_revisao: revisao,
  })
  if (error || !data) throw new Error(error?.message ?? 'Não foi possível salvar a redistribuição.')
  const r = data as EstadoAjuste
  if (!r.habilitado) throw new Error(r.motivo ?? 'Ciclo não habilitado.')
  return r
}

// PDVs marcados como novos no ciclo (tag 'novo_na_base' ou 'lacuna' no MES_TAG_PDV)
export async function carregarPdvsNovos(): Promise<
  Array<{
    cliente_codigo: string
    cliente_nome: string
    supervisor_codigo: string | null
    promotor_codigo: string | null
    tag_pdv: string | null
  }>
> {
  const dia = `${MES_TAG_PDV}-01`
  const { data, error } = await supabase
    .from('catalog_clientes')
    .select('cliente_codigo,cliente_nome,supervisor_codigo,promotor_codigo,tag_pdv')
    .in('tag_pdv', ['novo_na_base', 'lacuna'])
    .lte('vigencia_inicio', dia)
    .or(`vigencia_fim.is.null,vigencia_fim.gt.${dia}`)
    .order('cliente_codigo')
  if (error) throw new Error(error.message)
  return (data ?? []) as Array<{
    cliente_codigo: string
    cliente_nome: string
    supervisor_codigo: string | null
    promotor_codigo: string | null
    tag_pdv: string | null
  }>
}
