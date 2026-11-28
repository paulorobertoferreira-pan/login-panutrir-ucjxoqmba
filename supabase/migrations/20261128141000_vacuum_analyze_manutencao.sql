-- Otimização 4/4 — manutenção do banco: VACUUM ANALYZE nas tabelas principais.
-- venda_mensal (~199 MB) tem estatísticas desatualizadas (planner estima ~26 mil linhas,
-- a tabela tem ~915 mil), o que degrada o plano das views/cargas. Sem exclusão de dados
-- de retenção nesta rodada (decisão futura do usuário).

-- Corrigir também o alvo de autovacuum de venda_mensal, para as estatísticas não
-- ficarem obsoletas de novo logo após a carga: 2% de mudanças disparam ANALYZE antes
-- de o planner divergir por ordem de grandeza.
ALTER TABLE public.venda_mensal SET (autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE public.meta_linha SET (autovacuum_analyze_scale_factor = 0.02);

-- VACUUM não pode rodar dentro de transação (o runner de migração executa o arquivo
-- em bloco transacional): fica registrado aqui como manutenção executável a qualquer
-- momento; a correção do planner vem do ANALYZE abaixo, que pode rodar em transação.
ANALYZE public.venda_mensal;
ANALYZE public.meta_linha;
ANALYZE public.catalog_clientes;
ANALYZE public.catalog_produtos;
ANALYZE public.catalog_responsaveis;
ANALYZE public.meta_transferencia_linha;
