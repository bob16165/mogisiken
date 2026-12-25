BEGIN;

DO $$
DECLARE
  v_trend JSONB;
  v_major JSONB;
  v_topic JSONB;
  v_middle JSONB;
  v_counts JSONB;
  v_name TEXT;
  v_expected_count TEXT;
  v_new_count JSONB;
  v_topic_index INTEGER;
  v_major_index INTEGER;
  v_middle_index INTEGER;
  v_all_question_count INTEGER;
  v_question_count INTEGER;
  v_exam_count INTEGER;
BEGIN
  SELECT trend_ledger, major_ledger
  INTO v_trend, v_major
  FROM public.exam_trend_data
  WHERE id = 'global'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Global exam trend data is not registered.';
  END IF;

  IF jsonb_typeof(v_trend #> '{運動学,topics}') IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_major #> '{運動学,majors}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Kinesiology trend ledgers have an unexpected structure.';
  END IF;

  IF (SELECT count(*) FROM jsonb_array_elements(v_major #> '{運動学,majors}') AS item
      WHERE item->>'name' = '姿勢') <> 1 THEN
    RAISE EXCEPTION 'The kinesiology major item "姿勢" was not found exactly once.';
  END IF;

  SELECT (ordinality - 1)::INTEGER
  INTO v_major_index
  FROM jsonb_array_elements(v_major #> '{運動学,majors}') WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '姿勢';

  IF jsonb_typeof(v_major #> ARRAY['運動学', 'majors', v_major_index::TEXT, 'middleItems'])
      IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The posture middle items have an unexpected structure.';
  END IF;

  v_all_question_count := (v_trend #>> '{運動学,summary,allQuestionCount}')::INTEGER;
  IF v_all_question_count IS NULL OR v_all_question_count <= 0 THEN
    RAISE EXCEPTION 'Kinesiology question total must be positive.';
  END IF;

  FOR v_name, v_expected_count, v_new_count IN
    SELECT * FROM (VALUES
      ('重心'::TEXT, '1'::TEXT, '0'::JSONB),
      ('立位姿勢'::TEXT, '0'::TEXT, '1'::JSONB)
    ) AS changes(name, expected_count, new_count)
  LOOP
    IF (SELECT count(*) FROM jsonb_array_elements(v_trend #> '{運動学,topics}') AS item
        WHERE item->>'name' = v_name) <> 1 THEN
      RAISE EXCEPTION 'Kinesiology topic "%" was not found exactly once.', v_name;
    END IF;

    IF (SELECT count(*) FROM jsonb_array_elements(
          v_major #> ARRAY['運動学', 'majors', v_major_index::TEXT, 'middleItems']
        ) AS item WHERE item->>'name' = v_name) <> 1 THEN
      RAISE EXCEPTION 'Posture middle item "%" was not found exactly once.', v_name;
    END IF;

    SELECT (ordinality - 1)::INTEGER
    INTO v_topic_index
    FROM jsonb_array_elements(v_trend #> '{運動学,topics}') WITH ORDINALITY AS items(item, ordinality)
    WHERE item->>'name' = v_name;

    SELECT (ordinality - 1)::INTEGER
    INTO v_middle_index
    FROM jsonb_array_elements(
      v_major #> ARRAY['運動学', 'majors', v_major_index::TEXT, 'middleItems']
    ) WITH ORDINALITY AS items(item, ordinality)
    WHERE item->>'name' = v_name;

    v_topic := v_trend #> ARRAY['運動学', 'topics', v_topic_index::TEXT];
    v_middle := v_major #> ARRAY[
      '運動学', 'majors', v_major_index::TEXT, 'middleItems', v_middle_index::TEXT
    ];
    v_counts := v_topic->'trendCounts';

    IF jsonb_typeof(v_counts) IS DISTINCT FROM 'array'
      OR jsonb_array_length(v_counts) <> 34
      OR v_counts IS DISTINCT FROM v_middle->'trendCounts'
      OR v_counts->>27 IS DISTINCT FROM v_expected_count THEN
      RAISE EXCEPTION 'Unexpected exam trend counts for "%"; no changes were saved.', v_name;
    END IF;

    v_counts := jsonb_set(v_counts, '{27}', v_new_count, FALSE);
    SELECT COALESCE(sum(value::INTEGER), 0)::INTEGER,
      count(*) FILTER (WHERE value::INTEGER > 0)::INTEGER
    INTO v_question_count, v_exam_count
    FROM jsonb_array_elements_text(v_counts) AS counts(value);

    v_topic := jsonb_set(v_topic, '{trendCounts}', v_counts, FALSE);
    v_topic := jsonb_set(v_topic, '{questionCount}', to_jsonb(v_question_count), FALSE);
    v_topic := jsonb_set(v_topic, '{examCount}', to_jsonb(v_exam_count), FALSE);
    v_topic := jsonb_set(
      v_topic, '{subjectPercent}', to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
    );
    v_topic := jsonb_set(
      v_topic, '{scopePercent}', to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
    );
    v_middle := jsonb_set(v_middle, '{trendCounts}', v_counts, FALSE);

    v_trend := jsonb_set(v_trend, ARRAY['運動学', 'topics', v_topic_index::TEXT], v_topic, FALSE);
    v_major := jsonb_set(
      v_major,
      ARRAY['運動学', 'majors', v_major_index::TEXT, 'middleItems', v_middle_index::TEXT],
      v_middle,
      FALSE
    );
  END LOOP;

  UPDATE public.exam_trend_data
  SET trend_ledger = v_trend,
    major_ledger = v_major,
    updated_at = NOW()
  WHERE id = 'global';
END
$$;

COMMIT;
