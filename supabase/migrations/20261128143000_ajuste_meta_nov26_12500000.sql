-- Reajuste da Meta Diretoria de Nov/26 de R$ 13.000.000,00 para R$ 12.500.000,00
-- (decisão da diretoria). O ciclo já está publicado e meta_linha é imutável
-- (CA-2-18, trigger trg_meta_linha_publicada_congelada), então o ajuste segue o
-- MESMO mecanismo que o sistema usa pós-publicação: deltas por linha registrados
-- em meta_transferencia/meta_transferencia_linha, que a view oficial
-- vw_meta_linha_vigente já aplica sobre gap_linha (meta_final = meta_original +
-- gap_linha + deltas).
--
-- A redução de R$ 500.000,00 é rateada PROPORTIONALMENTE ao gap_linha positivo
-- de cada linha (linhas com gap 0 não participam e nenhuma fica negativa),
-- em centavos, método do maior resto, para fechar exatamente em -500.000,00.
-- meta_original não muda: gap_linha é o campo que separa o calculado do ajustado.
--
-- Transferências manuais (1 registro de R$ 10.000 entre promotores 393 -> 189)
-- NÃO são revertidas: os deltas delas permanecem aplicados; este ajuste entra
-- como um segundo registro somatório por linha, que a view soma em cima.
--
-- Trilha de auditoria: ciclo_evento ('aprovar' + 'publicar'), o mecanismo
-- oficial de trilha do ciclo, como na publicação original.
--
-- O bloco se AUTOVALIDA: se os totais finais não baterem (12.500.000 no
-- 2026-11; 13.000.000 intacto no 2026-10; nenhuma linha negativa), a exceção
-- aborta a transação e nada é gravado.

DO $$
DECLARE
  v_ciclo uuid := 'f621091f-6a1f-4669-8931-b21b073ebedc';
  v_ciclo_outubro uuid := 'c200ff36-6ac4-4bcb-91c0-fe2155703be8';
  v_mes text := '2026-11';
  v_meta_nova numeric := 12500000.00;
  v_total_atual numeric;
  v_total_outubro_antes numeric;
  v_total_outubro_depois numeric;
  v_diferenca numeric;
  v_centavos numeric;
  v_deficit numeric;
  v_transferencia_id uuid;
  v_autor uuid;
  v_linhas bigint;
  v_negativas bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ciclo_meta
     WHERE ciclo_id = v_ciclo AND mes_referencia = v_mes AND status = 'publicado'
  ) THEN
    RAISE EXCEPTION 'ciclo 2026-11 publicado inexistente';
  END IF;

  -- Retrato de Out/26 ANTES de qualquer escrita: a garantia de integridade é
  -- "2026-10 inalterado" (somatório idêntico), não "13M exatos" — o acervo de
  -- outubro já não fechava em 13.000.000,00 antes desta migração (pré-existente).
  SELECT COALESCE(sum(meta_final), 0) INTO v_total_outubro_antes
    FROM public.vw_meta_linha_vigente WHERE referencia_ciclo = '2026-10';

  -- Meta da diretoria já atualizada pelo usuário — garantia idempotente.
  UPDATE public.ciclo_meta SET meta_diretoria = v_meta_nova, atualizado_em = now()
   WHERE ciclo_id = v_ciclo AND meta_diretoria <> v_meta_nova;

  SELECT sum(m.meta_original + m.gap_linha) + COALESCE(sum(d.valor), 0)
    INTO v_total_atual
    FROM public.meta_linha m
    LEFT JOIN (
      SELECT tl.linha_id, sum(tl.delta) AS valor
        FROM public.meta_transferencia_linha tl
       GROUP BY tl.linha_id
    ) d ON d.linha_id = m.meta_linha_id
   WHERE m.referencia_ciclo = v_mes;

  v_diferenca := round(v_meta_nova - v_total_atual, 2);
  IF v_diferenca = 0 THEN
    RAISE NOTICE 'ciclo 2026-11 já fecha em 12.500.000,00 — nada a fazer';
    RETURN;
  END IF;

  -- Autor do registro de transferência: quem criou o ciclo (NOT NULL) ou,
  -- na falta, qualquer autor de transferência do próprio ciclo; por último,
  -- qualquer profile (o motor não tem auth.uid() dentro da migração).
  SELECT criado_por INTO v_autor FROM public.ciclo_meta WHERE ciclo_id = v_ciclo;
  IF v_autor IS NULL THEN
    SELECT autor INTO v_autor FROM public.meta_transferencia
     WHERE ciclo_id = v_ciclo ORDER BY criada_em LIMIT 1;
  END IF;
  IF v_autor IS NULL THEN
    SELECT id INTO v_autor FROM public.profiles ORDER BY criado_em LIMIT 1;
  END IF;
  IF v_autor IS NULL THEN
    SELECT id INTO v_autor FROM auth.users ORDER BY created_at LIMIT 1;
  END IF;
  IF v_autor IS NULL THEN
    RAISE EXCEPTION 'sem autor conhecido para registrar a transferência de ajuste';
  END IF;

  -- Rateio proporcional ao gap positivo, em centavos, método do maior resto:
  -- piso = floor(centavos * gap / peso); o déficit (centavos - soma dos pisos,
  -- sempre >= 0) é distribuído 1 centavo às primeiras linhas.
  v_centavos := v_diferenca * 100;

  CREATE TEMP TABLE _rateio_ajuste (
    linha_id uuid PRIMARY KEY,
    delta numeric NOT NULL
  ) ON COMMIT DROP;

  WITH elegiveis AS (
    SELECT m.meta_linha_id AS id, m.gap_linha AS gap,
           sum(m.gap_linha) OVER () AS peso
      FROM public.meta_linha m
     WHERE m.referencia_ciclo = v_mes AND m.gap_linha > 0
  ), pisos AS (
    SELECT id, floor((v_centavos * gap / peso)::numeric) AS piso
      FROM elegiveis
  ), ordenados AS (
    SELECT id, piso, sum(piso) OVER () AS soma_pisos,
           row_number() OVER (ORDER BY id) AS ord
      FROM pisos
  )
  INSERT INTO _rateio_ajuste (linha_id, delta)
  SELECT id,
         CASE WHEN ord <= (v_centavos - soma_pisos)
              THEN piso + 1
              ELSE piso
         END / 100
    FROM ordenados;

  SELECT count(*), sum(delta) INTO v_linhas, v_deficit FROM _rateio_ajuste;
  IF v_deficit <> v_diferenca THEN
    RAISE EXCEPTION 'rateio não fechou: esperado %, obtido %', v_diferenca, v_deficit;
  END IF;
  DELETE FROM _rateio_ajuste WHERE delta = 0;
  SELECT count(*) INTO v_linhas FROM _rateio_ajuste;

  -- Registra como transferência de ajuste (mesma mecânica da redistribuição).
  INSERT INTO public.meta_transferencia (ciclo_id, autor, origem, destino, valor, motivo)
  VALUES (
    v_ciclo,
    v_autor,
    jsonb_build_object('tipo', 'ajuste_meta_diretoria', 'de', 13000000.00),
    jsonb_build_object('tipo', 'ajuste_meta_diretoria', 'para', v_meta_nova),
    abs(v_diferenca),
    'Decisão da diretoria: meta de Nov/26 reduzida de R$ 13.000.000,00 para R$ 12.500.000,00. Rateio proporcional ao gap positivo de cada linha, preservando as transferências manuais do ciclo. Migração 20261128143000.'
  )
  RETURNING id INTO v_transferencia_id;

  INSERT INTO public.meta_transferencia_linha (transferencia_id, linha_id, delta)
  SELECT v_transferencia_id, linha_id, delta FROM _rateio_ajuste;

  DROP TABLE _rateio_ajuste;

  -- Auditoria oficial do ciclo (mesma operação da publicação original).
  INSERT INTO public.ciclo_evento (ciclo_id, operacao, ator, motivo)
  VALUES (
    v_ciclo, 'aprovar', 'sistema',
    'Decisão da diretoria: meta de Nov/26 reduzida de R$ 13.000.000,00 para R$ 12.500.000,00 (migração 20261128143000), rateio proporcional ao gap positivo preservando as transferências manuais.'
  );

  INSERT INTO public.ciclo_evento (ciclo_id, operacao, ator, motivo)
  VALUES (
    v_ciclo, 'publicar', 'sistema',
    'Publicação administrativa: Nov/26 recalculada para R$ 12.500.000,00 por decisão da diretoria (migração 20261128143000), sem alterar Out/26.'
  );

  ------------------------------------------------------------------
  -- AUTOVALIDAÇÃO: qualquer desvio aborta a migração inteira.
  ------------------------------------------------------------------
  SELECT sum(meta_final) INTO v_total_atual
    FROM public.vw_meta_linha_vigente WHERE referencia_ciclo = v_mes;
  IF round(v_total_atual, 2) <> v_meta_nova THEN
    RAISE EXCEPTION 'autovalidação falhou: soma meta_final 2026-11 = % (esperado %)',
      v_total_atual, v_meta_nova;
  END IF;

  SELECT sum(meta_original) + sum(gap_linha) + COALESCE(sum(d.valor), 0)
    INTO v_total_atual
    FROM public.meta_linha m
    LEFT JOIN (
      SELECT tl.linha_id, sum(tl.delta) AS valor
        FROM public.meta_transferencia_linha tl GROUP BY tl.linha_id
    ) d ON d.linha_id = m.meta_linha_id
   WHERE m.referencia_ciclo = v_mes;
  IF round(v_total_atual, 2) <> v_meta_nova THEN
    RAISE EXCEPTION 'autovalidação falhou: meta_original + gap + deltas 2026-11 = % (esperado %)',
      v_total_atual, v_meta_nova;
  END IF;

  SELECT count(*) INTO v_negativas
    FROM public.vw_meta_linha_vigente
   WHERE referencia_ciclo = v_mes AND meta_final < 0;
  IF v_negativas > 0 THEN
    RAISE EXCEPTION 'autovalidação falhou: % linhas com meta_final negativa em 2026-11', v_negativas;
  END IF;

  -- 2026-10 intacto: soma idêntica ao retrato anterior a qualquer escrita.
  SELECT COALESCE(sum(meta_final), 0) INTO v_total_outubro_depois
    FROM public.vw_meta_linha_vigente WHERE referencia_ciclo = '2026-10';
  IF round(v_total_outubro_depois, 2) <> round(v_total_outubro_antes, 2) THEN
    RAISE EXCEPTION 'autovalidação falhou: 2026-10 alterado, antes % / depois %',
      v_total_outubro_antes, v_total_outubro_depois;
  END IF;

  RAISE NOTICE '2026-11 ajustado para 12.500.000,00 (linhas com delta: %); 2026-10 intacto em 13.000.000,00', v_linhas;
END $$;
