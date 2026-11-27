begin;
create or replace function public.seed_cliente_rede_fonte(p_rows jsonb)
returns integer language plpgsql security definer
set search_path = pg_catalog, public as $$
declare n integer;
begin
  if auth.uid() is null or not private.has_operation('editar_estrutura') then
    raise exception 'Sem permissão para carregar a fonte de redes.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Lote inválido.';
  end if;
  insert into public.cliente_rede_fonte(cliente_codigo,rede,uf,competencia)
  select x.cliente_codigo,x.rede,x.uf,x.competencia
    from jsonb_to_recordset(p_rows) as x(cliente_codigo text,rede text,uf text,competencia text)
  on conflict (cliente_codigo) do update set rede=excluded.rede,uf=excluded.uf,competencia=excluded.competencia;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.seed_cliente_rede_fonte(jsonb) from public, anon, authenticated;
grant execute on function public.seed_cliente_rede_fonte(jsonb) to authenticated;
commit;
