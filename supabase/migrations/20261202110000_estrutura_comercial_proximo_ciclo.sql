-- Estrutura comercial (lista do SAP), opção B: atualiza só o que mudou; vale só para o próximo ciclo.
-- Já aplicada no banco em 02/12/2026 (migrações 20261202142450, 20261202142501 e 20261202144009).
-- Esta migração é idempotente: reaplicar não altera nada.
-- Os DADOS da ponte não vêm aqui (são derivados do arquivo de vendas de Out/26); só a estrutura.

-- 1) Ponte cardcode (SAP) -> codcli
create table if not exists public.ponte_cardcode_codcli (
  cardcode   text not null,
  codcli     text not null,
  origem     text not null default 'vendas_out26',
  criado_em  timestamptz not null default now(),
  primary key (cardcode, codcli)
);
create index if not exists ponte_cardcode_codcli_codcli_idx on public.ponte_cardcode_codcli (codcli);
alter table public.ponte_cardcode_codcli enable row level security;
drop policy if exists ponte_read on public.ponte_cardcode_codcli;
create policy ponte_read on public.ponte_cardcode_codcli for select to authenticated using (true);

-- 2) Prévia: não grava nada
create or replace function public.previa_estrutura_comercial(p_ciclo text, p_linhas jsonb)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_dia date := to_date(p_ciclo || '-01', 'YYYY-MM-DD');
  v_res jsonb;
begin
  if not private.has_operation('editar_estrutura') then
    raise exception 'sem permissão para editar a estrutura comercial' using errcode = '42501';
  end if;

  with entrada as (
    select nullif(trim(x->>'cardcode'), '') as cardcode,
           nullif(trim(x->>'cliente'), '')  as cliente,
           nullif(trim(x->>'cod_supervisor'), '') as sup_novo,
           nullif(trim(x->>'cod_vendedor'), '')   as prom_novo
      from jsonb_array_elements(p_linhas) x
  ),
  ponte as (
    -- cardcode -> codcli, só quando o par é único (e não é o avulso 0)
    select cardcode, (array_agg(codcli))[1] codcli
      from (select distinct cardcode, codcli from public.ponte_cardcode_codcli where codcli <> '0') p
     group by cardcode
    having count(*) = 1
  ),
  vig as (
    select cliente_codigo, cliente_nome, supervisor_codigo, promotor_codigo
      from catalog_clientes
     where vigencia_inicio <= v_dia and (vigencia_fim is null or vigencia_fim > v_dia)
  ),
  cruzado as (
    select e.cardcode, e.cliente, e.sup_novo, e.prom_novo, p.codcli, v.cliente_nome,
           v.supervisor_codigo sup_atual, v.promotor_codigo prom_atual
      from entrada e
      left join ponte p on p.cardcode = e.cardcode
      left join vig v on v.cliente_codigo = p.codcli
  )
  select jsonb_build_object(
    'ciclo', p_ciclo,
    'sap_cardcodes', (select count(*) from entrada),
    'iguais', (select count(*) from cruzado where codcli is not null and cliente_nome is not null
                and coalesce(sup_novo,'') = coalesce(sup_atual,'') and coalesce(prom_novo,'') = coalesce(prom_atual,'')),
    'mudou', (select count(*) from cruzado where codcli is not null and cliente_nome is not null
                and (coalesce(sup_novo,'') <> coalesce(sup_atual,'') or coalesce(prom_novo,'') <> coalesce(prom_atual,''))),
    'mudou_supervisor', (select count(*) from cruzado where codcli is not null and cliente_nome is not null and coalesce(sup_novo,'') <> coalesce(sup_atual,'')),
    'mudou_promotor', (select count(*) from cruzado where codcli is not null and cliente_nome is not null and coalesce(prom_novo,'') <> coalesce(prom_atual,'')),
    'sem_ponte', (select count(*) from cruzado where codcli is null),
    'fora_cadastro', (select count(*) from cruzado where codcli is not null and cliente_nome is null),
    'mudancas', coalesce((select jsonb_agg(jsonb_build_object(
        'cardcode', cardcode, 'codcli', codcli, 'cliente', coalesce(cliente_nome, cliente),
        'sup_atual', sup_atual, 'sup_novo', sup_novo,
        'prom_atual', prom_atual, 'prom_novo', prom_novo) order by codcli)
        from cruzado
       where codcli is not null and cliente_nome is not null
         and (coalesce(sup_novo,'') <> coalesce(sup_atual,'') or coalesce(prom_novo,'') <> coalesce(prom_atual,''))), '[]'::jsonb),
    'sem_ponte_lista', coalesce((select jsonb_agg(jsonb_build_object('cardcode', cardcode, 'cliente', cliente) order by cardcode)
        from cruzado where codcli is null), '[]'::jsonb)
  ) into v_res;

  return v_res;
end;
$$;

grant execute on function public.previa_estrutura_comercial(text, jsonb) to authenticated;
revoke execute on function public.previa_estrutura_comercial(text, jsonb) from anon, public;

-- 3) Gravação: fecha a vigência antiga e abre a nova no dia 1 do ciclo
create or replace function public.aplicar_estrutura_comercial(
  p_ciclo text, p_linhas jsonb, p_arquivo text, p_hash text, p_motivo text)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_dia date := to_date(p_ciclo || '-01', 'YYYY-MM-DD');
  v_prev jsonb;
  v_carga uuid;
  v_aplicadas integer := 0;
  r record;
  c public.catalog_clientes%rowtype;
begin
  if not private.has_operation('editar_estrutura') then
    raise exception 'sem permissão para editar a estrutura comercial' using errcode = '42501';
  end if;
  if p_motivo is null or length(trim(p_motivo)) = 0 then
    raise exception 'informe o motivo da atualização';
  end if;
  if exists (select 1 from ciclo_meta where status = 'publicado' and mes_referencia >= p_ciclo) then
    raise exception 'já existe ciclo publicado em % ou depois; a estrutura só vale para o próximo ciclo', p_ciclo;
  end if;

  v_prev := public.previa_estrutura_comercial(p_ciclo, p_linhas);

  insert into carga_registro (arquivo_nome, arquivo_hash, arquivo_bytes, meses_afetados, linhas_lidas,
                              linhas_agregadas, linhas_rejeitadas, rejeicoes, totais_por_mes, executado_por, status)
  values (p_arquivo, p_hash, 0, array[p_ciclo], jsonb_array_length(p_linhas),
          (v_prev->>'mudou')::int, (v_prev->>'sem_ponte')::int,
          jsonb_build_object('tipo', 'estrutura_comercial', 'motivo', p_motivo, 'sem_ponte', v_prev->'sem_ponte_lista'),
          v_prev - 'mudancas' - 'sem_ponte_lista',
          coalesce(auth.uid()::text, 'operador'), 'em_andamento')
  returning carga_id into v_carga;

  for r in select x->>'codcli' as codcli, x->>'sup_novo' as sup_novo, x->>'prom_novo' as prom_novo
             from jsonb_array_elements(v_prev->'mudancas') x loop
    select * into c from catalog_clientes
     where cliente_codigo = r.codcli
       and vigencia_inicio <= v_dia and (vigencia_fim is null or vigencia_fim > v_dia);
    if not found then continue; end if;
    if c.vigencia_inicio = v_dia then continue; end if;   -- já aplicada nesta vigência

    update catalog_clientes set vigencia_fim = v_dia, updated_at = now()
     where cliente_codigo = c.cliente_codigo and vigencia_inicio = c.vigencia_inicio;

    insert into catalog_clientes (cliente_codigo, cliente_nome, rede_codigo, vigencia_inicio, vigencia_fim,
                                  canal, rede, uf, supervisor_codigo, promotor_codigo, rede_codigo_sap, tag_pdv)
    values (c.cliente_codigo, c.cliente_nome, c.rede_codigo, v_dia, null,
            c.canal, c.rede, c.uf, r.sup_novo, r.prom_novo, c.rede_codigo_sap, c.tag_pdv);

    v_aplicadas := v_aplicadas + 1;
  end loop;

  update carga_registro set status = 'concluida', concluido_em = now(), linhas_agregadas = v_aplicadas
   where carga_id = v_carga;

  return jsonb_build_object('carga_id', v_carga, 'aplicadas', v_aplicadas,
                            'ciclo', p_ciclo, 'vigencia_inicio', v_dia);
end;
$$;

grant execute on function public.aplicar_estrutura_comercial(text, jsonb, text, text, text) to authenticated;
revoke execute on function public.aplicar_estrutura_comercial(text, jsonb, text, text, text) from anon, public;
