-- T3.2 / SPEC-1-003 — Calendário: dias úteis e Índice Sazonal por mês.
--
-- Dias úteis: seg–sex sem feriados (leitura provável da Q-09, confirmada pelos dados:
-- Out/26 = 22 = P-06). IS: a regra documentada (metodologia ago/26, mediana dos índices
-- anuais) dá 1,0045 para Out — NÃO reproduz o gabarito 1,0319 (P-05). Enquanto a Q-08
-- não for respondida, o IS de Out/26 vem do parâmetro oficial P-05 marcado como
-- pendente; os demais meses ficam sem IS (execução sai não reconciliada, protocolo
-- do AGENTS.md).

begin;

create table if not exists public.calendario_mes (
  mes          date primary key check (mes = date_trunc('month', mes)::date),
  dias_uteis   int not null check (dias_uteis between 0 and 31),
  is_valor     numeric(8,6),
  is_origem    text not null default 'pendente'
               check (is_origem in ('calculado','informado','pendente')),
  pendente_de  text,
  criado_em    timestamptz not null default now(),
  constraint calendario_is_pendente_ck
    check ((is_origem = 'pendente') = (pendente_de is not null and is_valor is null))
);
comment on table public.calendario_mes is
  'T3.2/SPEC-1-003: dias úteis e IS por mês. IS pendente da Q-08; Out/26 usa o valor oficial P-05.';

alter table public.calendario_mes enable row level security;
do $politicas$
begin
  if not exists (select 1 from pg_policy where polrelid='public.calendario_mes'::regclass and polname='calendario_read') then
    create policy calendario_read on public.calendario_mes for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policy where polrelid='public.calendario_mes'::regclass and polname='calendario_write') then
    create policy calendario_write on public.calendario_mes for all to authenticated
      using (private.has_operation('editar_parametros')) with check (private.has_operation('editar_parametros'));
  end if;
end;
$politicas$;

-- Carga inicial: só completa meses ausentes e não sobrescreve índices vigentes.
with dias_uteis as (
  select d::date mes, count(*) filter (where extract(dow from dia) between 1 and 5) dias_uteis
  from generate_series(date '2024-10-01', date '2026-10-01', interval '1 month') g(d)
  cross join lateral generate_series(d, d + interval '1 month - 1 day', interval '1 day') dias(dia)
  group by d
), is_outubro as (
  select (select p.valor_numero from public.parametros_valor p
    join public.parametros_versao v using (versao_id)
    where v.mes_referencia='2026-10' and v.status='oficial' and p.parametro_codigo='P-05') valor
)
insert into public.calendario_mes (mes,dias_uteis,is_valor,is_origem,pendente_de)
select d.mes,d.dias_uteis,
       case when d.mes=date '2026-10-01' then i.valor end,
       case when d.mes=date '2026-10-01' and i.valor is not null then 'informado' else 'pendente' end,
       'Q-08'
from dias_uteis d cross join is_outubro i
on conflict (mes) do nothing;

commit;
