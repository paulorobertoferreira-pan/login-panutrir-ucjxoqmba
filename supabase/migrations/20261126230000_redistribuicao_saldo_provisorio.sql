begin;
-- Fonte validada dos arquivos históricos; não altera catalog_clientes.
create table if not exists public.cliente_rede_fonte (
  cliente_codigo text primary key,
  rede text not null,
  uf text not null,
  competencia text not null,
  origem text not null default 'arquivos_historicos_validados'
);
alter table public.cliente_rede_fonte enable row level security;
revoke all on public.cliente_rede_fonte from public, anon, authenticated;
grant select on public.cliente_rede_fonte to authenticated;
drop policy if exists cliente_rede_fonte_read on public.cliente_rede_fonte;
create policy cliente_rede_fonte_read on public.cliente_rede_fonte for select to authenticated using (true);
comment on table public.cliente_rede_fonte is 'Rede/UF reconstruídos das planilhas históricas, última competência e Q-04. Não é o cadastro oficial.';
-- Saldo provisório só existe na tela. A RPC recebe retiradas e destinos já
-- completos e grava tudo numa única transação, preservando a Meta Diretoria.
create or replace function public.redistribuir_meta_saldo(
  p_mes text,
  p_movimentos jsonb default '[]'::jsonb,
  p_motivo text default null,
  p_revisao bigint default null
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  c public.ciclo_meta;
  total numeric;
  negativas bigint;
  n bigint;
  rev bigint;
  tid uuid;
  mov record;
  unidade jsonb;
  eh_retirada boolean;
  rede text;
  parcela record;
  distribuido numeric;
  ids uuid[] := '{}';
  valores numeric[] := '{}';
  retiradas numeric := 0;
  alocacoes numeric := 0;
  origens uuid[] := '{}';
  destinos uuid[] := '{}';
  saldo_origem numeric;
begin
  if auth.uid() is null or not private.has_operation('editar_parametros')
     or not exists (select 1 from public.carteiras_de('consulta_diretoria', p_mes) x where x = 'EMPRESA') then
    raise exception 'Ajuste exige acesso à empresa e permissão de editar parâmetros.' using errcode = '42501';
  end if;
  select * into c from public.ciclo_meta where mes_referencia = p_mes and status = 'publicado' for update;
  if not found or p_mes <= '2026-10' then
    return jsonb_build_object('habilitado', false, 'motivo', 'O ajuste imediato começa no próximo ciclo publicado que fechar na Meta Diretoria.');
  end if;
  select count(*), sum(meta_final), count(*) filter (where meta_final < 0 or meta_final <> round(meta_final, 2))
    into n, total, negativas from public.vw_meta_linha_vigente where referencia_ciclo = p_mes;
  if n = 0 or total is distinct from c.meta_diretoria or negativas > 0 then
    return jsonb_build_object('habilitado', false, 'motivo', 'A meta precisa fechar na Meta Diretoria, em centavos e sem linhas negativas.');
  end if;
  select count(*) into rev from public.meta_transferencia where ciclo_id = c.ciclo_id;
  if p_movimentos is null or jsonb_array_length(p_movimentos) = 0 then
    return jsonb_build_object('habilitado', true, 'revisao', rev);
  end if;
  if p_revisao is distinct from rev then
    raise exception 'A meta mudou. Atualize a consulta antes de salvar.';
  end if;
  if coalesce(length(btrim(p_motivo)), 0) not between 1 and 500 then
    raise exception 'Informe um motivo para a redistribuição.';
  end if;
  if jsonb_typeof(p_movimentos) is distinct from 'array' then
    raise exception 'Movimentos inválidos.';
  end if;

  -- Primeiro valida cada retirada/destino e calcula os deltas por linha.
  for mov in select value, ordinality from jsonb_array_elements(p_movimentos) with ordinality loop
    unidade := mov.value->'unidade';
    eh_retirada := mov.value->>'tipo' = 'retirada';
    if mov.value->>'tipo' not in ('retirada', 'destino') then
      raise exception 'Tipo de movimento inválido.';
    end if;
    if jsonb_typeof(unidade) is distinct from 'object' then
      raise exception 'Unidade inválida.';
    end if;
    if (mov.value->>'valor')::numeric is null or (mov.value->>'valor')::numeric <= 0
       or (mov.value->>'valor')::numeric <> round((mov.value->>'valor')::numeric, 2) then
      raise exception 'Cada movimento precisa ter valor positivo em centavos.';
    end if;
    if eh_retirada then retiradas := retiradas + (mov.value->>'valor')::numeric;
    else alocacoes := alocacoes + (mov.value->>'valor')::numeric;
    end if;
    -- Retirada e destino na mesma unidade inteira não têm efeito útil.
    if exists (
      select 1 from jsonb_array_elements(p_movimentos) anterior
      where anterior->>'tipo' = case when eh_retirada then 'destino' else 'retirada' end
        and anterior->'unidade' = unidade
    ) then
      raise exception 'Origem e destino não podem ser a mesma unidade.';
    end if;

    if unidade->>'tipo' = 'rede' then
      rede := btrim(unidade->>'rede');
      if rede = '' or upper(rede) in ('CLIENTES', 'AVULSO', 'SEM REDE') then
        raise exception 'Selecione uma rede válida; clientes avulsos não formam rede.';
      end if;
    elsif unidade->>'tipo' = 'supervisor' then
      if coalesce(btrim(unidade->>'supervisor'), '') = '' then raise exception 'Supervisor obrigatório.'; end if;
    elsif unidade->>'tipo' = 'promotor' then
      if coalesce(btrim(unidade->>'promotor'), '') = '' or not (unidade ? 'supervisor') then
        raise exception 'Promotor e supervisor são obrigatórios.';
      end if;
    elsif unidade->>'tipo' = 'loja' then
      if coalesce(btrim(unidade->>'cliente'), '') = '' then raise exception 'Loja obrigatória.'; end if;
    elsif unidade->>'tipo' = 'produto' then
      if coalesce(btrim(unidade->>'sku'), '') = '' then raise exception 'Produto obrigatório.'; end if;
      if unidade->>'cliente' is not null and coalesce(btrim(unidade->>'cliente'), '') = '' then
        raise exception 'Loja do produto inválida.';
      end if;
    else
      raise exception 'Tipo de unidade inválido.';
    end if;

    -- A origem de uma retirada precisa ter saldo positivo suficiente.
    if eh_retirada then
      select coalesce(sum(m.meta_final), 0) into saldo_origem
        from public.vw_meta_linha_vigente m
       where m.referencia_ciclo = p_mes
         and case unidade->>'tipo'
           when 'supervisor' then m.supervisor is not distinct from unidade->>'supervisor'
           when 'promotor' then m.promotor = unidade->>'promotor' and m.supervisor is not distinct from unidade->>'supervisor'
           when 'loja' then m.cliente = unidade->>'cliente'
           when 'produto' then m.sku = unidade->>'sku' and (unidade->>'cliente' is null or m.cliente = unidade->>'cliente')
           when 'rede' then m.cliente in (select cliente_codigo from public.cliente_rede_fonte where cliente_rede_fonte.rede = unidade->>'rede')
         end;
      if saldo_origem < (mov.value->>'valor')::numeric then
        raise exception 'Valor maior que a meta disponível na origem.';
      end if;
    end if;

    distribuido := 0;
    for parcela in
      with elegiveis as (
        select m.meta_linha_id id, m.meta_final saldo
          from public.vw_meta_linha_vigente m
         where m.referencia_ciclo = p_mes and m.meta_final > 0
           and case unidade->>'tipo'
             when 'supervisor' then m.supervisor is not distinct from unidade->>'supervisor'
             when 'promotor' then m.promotor = unidade->>'promotor' and m.supervisor is not distinct from unidade->>'supervisor'
             when 'loja' then m.cliente = unidade->>'cliente'
             when 'produto' then m.sku = unidade->>'sku' and (unidade->>'cliente' is null or m.cliente = unidade->>'cliente')
             when 'rede' then m.cliente in (select cliente_codigo from public.cliente_rede_fonte where cliente_rede_fonte.rede = unidade->>'rede')
           end
      ), pesos as (
        select id, saldo, sum(saldo) over (order by id rows unbounded preceding) acumulado,
               sum(saldo) over () peso from elegiveis
      )
      select id, (floor((mov.value->>'valor')::numeric * 100 * acumulado / peso)
                  - floor((mov.value->>'valor')::numeric * 100 * (acumulado - saldo) / peso)) / 100 valor,
             peso from pesos
    loop
      if eh_retirada and (mov.value->>'valor')::numeric > parcela.peso then
        raise exception 'Valor maior que a meta positiva disponível na origem.';
      end if;
      if not eh_retirada and parcela.id = any(origens) then
        -- A linha que teve retirada pode receber de outra origem, mas o saldo
        -- final nunca pode ficar negativo; a consolidação abaixo faz essa prova.
        null;
      end if;
      if eh_retirada then origens := array_append(origens, parcela.id);
      else destinos := array_append(destinos, parcela.id);
      end if;
      if parcela.valor <> 0 then
        ids := array_append(ids, parcela.id);
        valores := array_append(valores, case when eh_retirada then -parcela.valor else parcela.valor end);
      end if;
      distribuido := distribuido + parcela.valor;
    end loop;
    if distribuido <> (mov.value->>'valor')::numeric then
      raise exception 'Não há linhas elegíveis suficientes para o movimento.';
    end if;
  end loop;

  if retiradas <> alocacoes then
    raise exception 'Saldo pendente: retire e realoque exatamente o mesmo valor antes de salvar.';
  end if;
  if retiradas <= 0 then raise exception 'Informe pelo menos uma retirada e uma realocação.'; end if;

  -- Consolida os deltas por linha e garante que nenhuma fique negativa.
  for parcela in
    with movimentos as (
      select unnest(ids) id, unnest(valores) delta
    ), somados as (
      select id, sum(delta) delta from movimentos group by id
    )
    select s.id, s.delta, m.meta_final + s.delta novo_saldo
      from somados s join public.vw_meta_linha_vigente m on m.meta_linha_id = s.id
  loop
    if parcela.novo_saldo < 0 then
      raise exception 'A redistribuição deixaria uma linha com meta negativa.';
    end if;
  end loop;

  insert into public.meta_transferencia(ciclo_id, autor, origem, destino, valor, motivo)
    values (c.ciclo_id, auth.uid(), p_movimentos, jsonb_build_object('saldo_provisorio', true),
            retiradas, btrim(p_motivo)) returning id into tid;
  insert into public.meta_transferencia_linha(transferencia_id, linha_id, delta)
    select tid, x.id, sum(x.delta) from unnest(ids, valores) x(id, delta) group by x.id;

  return jsonb_build_object('habilitado', true, 'revisao', rev + 1,
    'transferencia_id', tid, 'retirado', retiradas, 'realocado', alocacoes);
end;
$$;
revoke all on function public.redistribuir_meta_saldo(text, jsonb, text, bigint) from public, anon, authenticated;
grant execute on function public.redistribuir_meta_saldo(text, jsonb, text, bigint) to authenticated;

commit;
