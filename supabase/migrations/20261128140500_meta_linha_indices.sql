-- Otimização 2/4 — índices compostos em meta_linha para acelerar as views
-- vw_meta_promotor / vw_meta_supervisor (agregação por ciclo + responsável).
-- Verificado antes de escrever (db_describe_object): estes índices JÁ EXISTEM com a
-- definição exata pedida — idx_meta_linha_promotor (referencia_ciclo, promotor) e
-- idx_meta_linha_supervisor (referencia_ciclo, supervisor) — criados na migração
-- t73_meta_linha. Para não duplicar, a migração apenas garante existência
-- (CREATE INDEX IF NOT EXISTS é idempotente e sem efeito quando já há um igual).
-- Colunas confirmadas no schema real: referencia_ciclo, promotor, supervisor (nomes
-- originais, sem prefixo cd_).

CREATE INDEX IF NOT EXISTS idx_meta_linha_promotor
  ON public.meta_linha USING btree (referencia_ciclo, promotor);
CREATE INDEX IF NOT EXISTS idx_meta_linha_supervisor
  ON public.meta_linha USING btree (referencia_ciclo, supervisor);

-- Manutenção: estatísticas frescas nos índices da tabela grande do ciclo
ANALYZE public.meta_linha;
