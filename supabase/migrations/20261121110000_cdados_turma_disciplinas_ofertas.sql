-- CDADOS: disciplinas de cada turma (colunas da matriz em Gerenciamento).
--
-- 1. Passam a incluir as disciplinas cadastradas na turma (cdados_ofertas, tela Turmas), além das
--    que têm curso no Moodle ou aparecem no cronograma. Assim uma turma nova mostra as disciplinas
--    antes de os cursos existirem no Moodle e antes de o cronograma ser montado.
-- 2. A ordem das colunas segue as linhas do cronograma da turma; o que não está na grade vem depois,
--    na ordem geral do curso (como antes).
-- As colunas da view continuam as mesmas, na mesma ordem (exigência do create or replace).

create or replace view public.cdados_v_turma_disciplinas
with (security_invoker = true) as
select
  t.turma_id,
  t.disciplina_codigo,
  d.nome,
  d.nome_curto,
  j.inicio_disciplina,
  j.fim_disciplina,
  j.av_inicio,
  j.av_fim,
  j.rec_inicio,
  j.rec_fim,
  row_number() over (
    partition by t.turma_id
    order by l.posicao nulls last, (d.ordem = 0), d.ordem, j.inicio_disciplina nulls last,
             t.disciplina_codigo
  )::int as ordem,
  coalesce(d.equivalente_a, d.codigo) as principal
from (
  select turma_id, disciplina_codigo from public.cdados_moodle_cursos
  where turma_id is not null and disciplina_codigo is not null and not recuperacao
  union
  select turma_id, disciplina_codigo from public.cdados_cronograma_eventos
  where disciplina_codigo is not null
  union
  select turma_id, disciplina_codigo from public.cdados_ofertas
) t
join public.cdados_disciplinas d on d.codigo = t.disciplina_codigo
left join public.cdados_v_janelas j
  on j.turma_id = t.turma_id and j.disciplina_codigo = t.disciplina_codigo
left join public.cdados_cronograma_linhas l
  on l.turma_id = t.turma_id and l.disciplina_codigo = t.disciplina_codigo;

notify pgrst, 'reload schema';
