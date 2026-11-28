-- Correção de consistência: vw_consulta_empresa agregava meta_linha CRUA, ignorando
-- os deltas de ajuste (meta_transferencia_linha) que vw_meta_linha_vigente soma ao
-- gap_linha. Resultado: nível empresa mostrava 13.000.000 para 2026-11 enquanto o
-- drill-down (vw_meta_linha_vigente) mostrava 12.500.000.
-- Agora TODA a agregação (totais, regimes, promotores) parte de vw_meta_linha_vigente.
-- Mesmas colunas/formato jsonb de antes — o consumo na tela /consulta (maybeSingle por
-- ciclo, cast para o tipo de vw_meta_promotor) não muda.
-- security_invoker = true: herda o RLS de meta_linha via a view vigente (só authenticated).

create or replace view public.vw_consulta_empresa
with (security_invoker = true) as
select
  v.referencia_ciclo,
  -- Totais da empresa (cartões): Meta Original, GAP, Meta Final, combinações
  count(*) as combinacoes,
  count(distinct v.cliente) as clientes,
  sum(v.meta_original) as total_meta_original,
  sum(v.gap_linha) as total_gap,
  sum(v.meta_final) as total_meta_final,
  -- Distribuição por regime (chips), como em vw_meta_regime, ordenada por regime
  (
    select jsonb_agg(
             jsonb_build_object(
               'regime', rg.regime,
               'combinacoes', rg.combinacoes,
               'meta_original', rg.meta_original,
               'gap_linha', rg.gap_linha,
               'meta_final', rg.meta_final
             ) order by rg.regime
           )
    from (
      select v2.regime,
             count(*) as combinacoes,
             sum(v2.meta_original) as meta_original,
             sum(v2.gap_linha) as gap_linha,
             sum(v2.meta_final) as meta_final
      from public.vw_meta_linha_vigente v2
      where v2.referencia_ciclo = v.referencia_ciclo
      group by v2.regime
    ) rg
  ) as regimes,
  -- Lista de promotores, como em vw_meta_promotor (coluna "supervisor" para o filtro),
  -- ordenada pela Meta Final como a tela já exibe
  (
    select jsonb_agg(
             jsonb_build_object(
               'supervisor', pr.supervisor,
               'promotor', pr.promotor,
               'combinacoes', pr.combinacoes,
               'clientes', pr.clientes,
               'meta_original', pr.meta_original,
               'gap_linha', pr.gap_linha,
               'meta_final', pr.meta_final
             ) order by pr.meta_final desc
           )
    from (
      select v3.supervisor,
             v3.promotor,
             count(*) as combinacoes,
             count(distinct v3.cliente) as clientes,
             sum(v3.meta_original) as meta_original,
             sum(v3.gap_linha) as gap_linha,
             sum(v3.meta_final) as meta_final
      from public.vw_meta_linha_vigente v3
      where v3.referencia_ciclo = v.referencia_ciclo
      group by v3.supervisor, v3.promotor
    ) pr
  ) as promotores
from public.vw_meta_linha_vigente v
group by v.referencia_ciclo;

grant select on public.vw_consulta_empresa to authenticated;
revoke all on public.vw_consulta_empresa from anon;

-- Validação (asserts): 2026-11 deve fechar em 12.500.000,00 (ajuste da diretoria,
-- deltas aplicados) e 2026-10 permanece em 12.988.257,86 (deltas pré-existentes).
-- Também garante que os chips de regime e a lista de promotores somam o mesmo total.
do $$
declare
  v_nov numeric;
  v_out numeric;
  r record;
  soma_regimes numeric;
  soma_promotores numeric;
begin
  select total_meta_final into v_nov from public.vw_consulta_empresa where referencia_ciclo = '2026-11';
  select total_meta_final into v_out from public.vw_consulta_empresa where referencia_ciclo = '2026-10';

  if v_nov is null or round(v_nov, 2) <> 12500000.00 then
    raise exception 'vw_consulta_empresa 2026-11: total_meta_final esperado 12500000.00, obtido %', v_nov;
  end if;
  if v_out is null or round(v_out, 2) <> 12988257.86 then
    raise exception 'vw_consulta_empresa 2026-10: total_meta_final esperado 12988257.86, obtido %', v_out;
  end if;

  for r in
    select referencia_ciclo, total_meta_final, regimes, promotores
    from public.vw_consulta_empresa
    where referencia_ciclo in ('2026-10', '2026-11')
  loop
    select coalesce(sum((e->>'meta_final')::numeric), 0)
      into soma_regimes from jsonb_array_elements(r.regimes) e;
    select coalesce(sum((e->>'meta_final')::numeric), 0)
      into soma_promotores from jsonb_array_elements(r.promotores) e;

    if round(soma_regimes, 2) <> round(r.total_meta_final, 2) then
      raise exception 'vw_consulta_empresa %: soma dos regimes (%) difere do total (%)',
        r.referencia_ciclo, soma_regimes, r.total_meta_final;
    end if;
    if round(soma_promotores, 2) <> round(r.total_meta_final, 2) then
      raise exception 'vw_consulta_empresa %: soma dos promotores (%) difere do total (%)',
        r.referencia_ciclo, soma_promotores, r.total_meta_final;
    end if;
  end loop;

  raise notice 'vw_consulta_empresa validada: 2026-11 = %, 2026-10 = %', v_nov, v_out;
end $$;
