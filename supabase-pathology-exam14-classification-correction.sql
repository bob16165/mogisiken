BEGIN;

DO $$
DECLARE
  v_trend JSONB;
  v_major JSONB;
  v_general_topic JSONB;
  v_classification_topic JSONB;
  v_general_counts JSONB;
  v_classification_counts JSONB;
  v_general_middle JSONB;
  v_classification_middle JSONB;
  v_general_middle_counts JSONB;
  v_classification_middle_counts JSONB;
  v_topic_general_index INTEGER;
  v_topic_classification_index INTEGER;
  v_inflammation_index INTEGER;
  v_middle_general_index INTEGER;
  v_middle_classification_index INTEGER;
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

  IF jsonb_typeof(v_trend #> '{病理学,topics}') IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_major #> '{病理学,majors}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Pathology trend ledgers have an unexpected structure.';
  END IF;

  IF (SELECT count(*) FROM jsonb_array_elements(v_trend #> '{病理学,topics}') AS item
      WHERE item->>'name' IN ('炎症の一般', '炎症の分類')) <> 2 THEN
    RAISE EXCEPTION 'Expected pathology topic entries were not found exactly once.';
  END IF;

  SELECT (ordinality - 1)::INTEGER
  INTO v_topic_general_index
  FROM jsonb_array_elements(v_trend #> '{病理学,topics}') WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '炎症の一般';

  SELECT (ordinality - 1)::INTEGER
  INTO v_topic_classification_index
  FROM jsonb_array_elements(v_trend #> '{病理学,topics}') WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '炎症の分類';

  v_general_topic := v_trend #> ARRAY['病理学', 'topics', v_topic_general_index::TEXT];
  v_classification_topic := v_trend #> ARRAY['病理学', 'topics', v_topic_classification_index::TEXT];
  v_general_counts := v_general_topic->'trendCounts';
  v_classification_counts := v_classification_topic->'trendCounts';

  IF jsonb_typeof(v_general_counts) IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_classification_counts) IS DISTINCT FROM 'array'
    OR jsonb_array_length(v_general_counts) <> 34
    OR jsonb_array_length(v_classification_counts) <> 34
    OR v_general_counts->>13 IS DISTINCT FROM '1'
    OR v_classification_counts->>13 IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Expected exam 14 topic counts (general 1, classification 0) were not found.';
  END IF;

  v_all_question_count := (v_trend #>> '{病理学,summary,allQuestionCount}')::INTEGER;
  IF v_all_question_count <= 0 THEN
    RAISE EXCEPTION 'Pathology question total must be positive.';
  END IF;

  v_general_counts := jsonb_set(v_general_counts, '{13}', '0'::JSONB, FALSE);
  v_classification_counts := jsonb_set(v_classification_counts, '{13}', '1'::JSONB, FALSE);

  SELECT COALESCE(sum(value::INTEGER), 0)::INTEGER,
    count(*) FILTER (WHERE value::INTEGER > 0)::INTEGER
  INTO v_question_count, v_exam_count
  FROM jsonb_array_elements_text(v_general_counts) AS counts(value);
  v_general_topic := jsonb_set(v_general_topic, '{trendCounts}', v_general_counts, FALSE);
  v_general_topic := jsonb_set(v_general_topic, '{questionCount}', to_jsonb(v_question_count), FALSE);
  v_general_topic := jsonb_set(v_general_topic, '{examCount}', to_jsonb(v_exam_count), FALSE);
  v_general_topic := jsonb_set(
    v_general_topic, '{subjectPercent}',
    to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
  );
  v_general_topic := jsonb_set(
    v_general_topic, '{scopePercent}',
    to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
  );

  SELECT COALESCE(sum(value::INTEGER), 0)::INTEGER,
    count(*) FILTER (WHERE value::INTEGER > 0)::INTEGER
  INTO v_question_count, v_exam_count
  FROM jsonb_array_elements_text(v_classification_counts) AS counts(value);
  v_classification_topic := jsonb_set(v_classification_topic, '{trendCounts}', v_classification_counts, FALSE);
  v_classification_topic := jsonb_set(v_classification_topic, '{questionCount}', to_jsonb(v_question_count), FALSE);
  v_classification_topic := jsonb_set(v_classification_topic, '{examCount}', to_jsonb(v_exam_count), FALSE);
  v_classification_topic := jsonb_set(
    v_classification_topic, '{subjectPercent}',
    to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
  );
  v_classification_topic := jsonb_set(
    v_classification_topic, '{scopePercent}',
    to_jsonb(round(v_question_count * 100.0 / v_all_question_count, 1)), FALSE
  );

  v_trend := jsonb_set(
    v_trend, ARRAY['病理学', 'topics', v_topic_general_index::TEXT], v_general_topic, FALSE
  );
  v_trend := jsonb_set(
    v_trend, ARRAY['病理学', 'topics', v_topic_classification_index::TEXT], v_classification_topic, FALSE
  );

  IF (SELECT count(*) FROM jsonb_array_elements(v_major #> '{病理学,majors}') AS item
      WHERE item->>'name' = '炎症') <> 1 THEN
    RAISE EXCEPTION 'The pathology major item "炎症" was not found exactly once.';
  END IF;

  SELECT (ordinality - 1)::INTEGER
  INTO v_inflammation_index
  FROM jsonb_array_elements(v_major #> '{病理学,majors}') WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '炎症';

  IF (SELECT count(*) FROM jsonb_array_elements(
        v_major #> ARRAY['病理学', 'majors', v_inflammation_index::TEXT, 'middleItems']
      ) AS item
      WHERE item->>'name' IN ('一般', '分類')) <> 2 THEN
    RAISE EXCEPTION 'Expected middle items "一般" and "分類" were not found exactly once.';
  END IF;

  SELECT (ordinality - 1)::INTEGER
  INTO v_middle_general_index
  FROM jsonb_array_elements(
    v_major #> ARRAY['病理学', 'majors', v_inflammation_index::TEXT, 'middleItems']
  ) WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '一般';

  SELECT (ordinality - 1)::INTEGER
  INTO v_middle_classification_index
  FROM jsonb_array_elements(
    v_major #> ARRAY['病理学', 'majors', v_inflammation_index::TEXT, 'middleItems']
  ) WITH ORDINALITY AS items(item, ordinality)
  WHERE item->>'name' = '分類';

  v_general_middle := v_major #> ARRAY[
    '病理学', 'majors', v_inflammation_index::TEXT, 'middleItems', v_middle_general_index::TEXT
  ];
  v_classification_middle := v_major #> ARRAY[
    '病理学', 'majors', v_inflammation_index::TEXT, 'middleItems', v_middle_classification_index::TEXT
  ];
  v_general_middle_counts := v_general_middle->'trendCounts';
  v_classification_middle_counts := v_classification_middle->'trendCounts';

  IF jsonb_typeof(v_general_middle_counts) IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_classification_middle_counts) IS DISTINCT FROM 'array'
    OR jsonb_array_length(v_general_middle_counts) <> 34
    OR jsonb_array_length(v_classification_middle_counts) <> 34
    OR v_general_middle_counts->>13 IS DISTINCT FROM '1'
    OR v_classification_middle_counts->>13 IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Expected exam 14 middle-item counts (general 1, classification 0) were not found.';
  END IF;

  v_general_middle_counts := jsonb_set(v_general_middle_counts, '{13}', '0'::JSONB, FALSE);
  v_classification_middle_counts := jsonb_set(v_classification_middle_counts, '{13}', '1'::JSONB, FALSE);
  v_general_middle := jsonb_set(v_general_middle, '{trendCounts}', v_general_middle_counts, FALSE);
  v_classification_middle := jsonb_set(
    v_classification_middle, '{trendCounts}', v_classification_middle_counts, FALSE
  );
  v_major := jsonb_set(
    v_major,
    ARRAY[
      '病理学', 'majors', v_inflammation_index::TEXT, 'middleItems', v_middle_general_index::TEXT
    ],
    v_general_middle,
    FALSE
  );
  v_major := jsonb_set(
    v_major,
    ARRAY[
      '病理学', 'majors', v_inflammation_index::TEXT, 'middleItems', v_middle_classification_index::TEXT
    ],
    v_classification_middle,
    FALSE
  );

  UPDATE public.exam_trend_data
  SET trend_ledger = v_trend,
    major_ledger = v_major,
    updated_at = NOW()
  WHERE id = 'global';
END
$$;

COMMIT;
