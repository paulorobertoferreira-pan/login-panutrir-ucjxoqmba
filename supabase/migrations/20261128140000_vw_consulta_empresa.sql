-- Otimização 1/4 — agregação da consulta em UMA requisição (PostgREST não faz GROUP BY:
-- PGRST123). A tela /consulta hoje faz duas chamadas (vw_meta_regime + vw_meta_promotor)
-- para montar nível empresa; esta view devolve totais + chips de regime + lista de
-- promotores no formato que a tela já consome, numa linha só.
-- security_invoker = true: a view herda o RLS de meta_linha (só authenticated vê).
-- Os cálculos de salvar/redistribuir (redistribuir_meta_saldo, transferir_meta_vigente)
-- não são alterados por esta migração.

create or replace view public.vw_consulta_empresa
with (security_invoker = true) as
select
  m.referencia_ciclo,
  -- Totais da empresa (cartões): Meta Original, GAP, Meta Final, combinações
  count(*) as combinacoes,
  count(distinct m.cliente) as clientes,
  sum(m.meta_original) as total_meta_original,
  sum(m.gap_linha) as total_gap,
  sum(m.meta_final) as total_meta_final,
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
      select m2.regime,
             count(*) as combinacoes,
             sum(m2.meta_original) as meta_original,
             sum(m2.gap_linha) as gap_linha,
             sum(m2.meta_final) as meta_final
      from public.meta_linha m2
      where m2.referencia_ciclo = m.referencia_ciclo
      group by m2.regime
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
      select m3.supervisor,
             m3.promotor,
             count(*) as combinacoes,
             count(distinct m3.cliente) as clientes,
             sum(m3.meta_original) as meta_original,
             sum(m3.gap_linha) as gap_linha,
             sum(m3.meta_final) as meta_final
      from public.meta_linha m3
      where m3.referencia_ciclo = m.referencia_ciclo
      group by m3.supervisor, m3.promotor
    ) pr
  ) as promotores
from public.meta_linha m
group by m.referencia_ciclo;

grant select on public.vw_consulta_empresa to authenticated;
revoke all on public.vw_consulta_empresa from anon;
