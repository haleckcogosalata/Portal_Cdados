-- CDADOS: desempenho das telas.
--  * cdados_v_matriz sem subconsultas por célula (agregações únicas + joins);
--  * cdados_v_disciplinas_resumo com uma agregação em vez de 6 subconsultas por disciplina;
--  * cdados_v_turmas_resumo para o seletor de turmas;
--  * cdados_matriz_turma(): a turma inteira em uma única chamada (evita paginar a view pesada).

create or replace view public.cdados_v_matriz
with (security_invoker = true) as
with av as (
  select n.aluno_id, c.turma_id, c.disciplina_codigo, max(n.nota_0_10) as nota
    from public.cdados_moodle_notas n
    join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
   where not c.recuperacao and c.turma_id is not null and c.disciplina_codigo is not null
     and n.aluno_id is not null
   group by n.aluno_id, c.turma_id, c.disciplina_codigo
), rec as (
  select n.aluno_id, c.disciplina_codigo, max(n.nota_0_10) as nota
    from public.cdados_moodle_notas n
    join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
   where c.recuperacao and c.disciplina_codigo is not null and n.aluno_id is not null
   group by n.aluno_id, c.disciplina_codigo
), ac as (
  select an.aluno_id, an.disciplina_codigo,
         max(an.media_final) as media,
         bool_or(an.pendente) as pendente,
         (array_agg(an.situacao order by an.media_final desc nulls last))[1] as situacao
    from public.cdados_academico_notas an
   where an.aluno_id is not null and an.disciplina_codigo is not null
   group by an.aluno_id, an.disciplina_codigo
), mo as (
  select distinct on (p.aluno_id, c.turma_id, c.disciplina_codigo)
         p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg, p.ultimo_acesso_raw
    from public.cdados_moodle_participantes p
    join public.cdados_moodle_cursos c on c.id_curso = p.id_curso
   where not c.recuperacao and c.turma_id is not null and c.disciplina_codigo is not null
     and p.aluno_id is not null
   order by p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg nulls last
)
select
  i.turma_id,
  i.aluno_id,
  a.nome as aluno_nome,
  td.disciplina_codigo,
  av.nota as moodle_avaliacao,
  rec.nota as moodle_pos_rec,
  ac.media as acad_media,
  coalesce(ac.pendente, false) as acad_pendente,
  ac.situacao as acad_situacao,
  mo.ultimo_acesso_seg,
  mo.ultimo_acesso_raw,
  (mo.aluno_id is not null or av.aluno_id is not null) as inscrito_moodle
from public.cdados_inscricoes i
join public.cdados_alunos a on a.id = i.aluno_id
join public.cdados_v_turma_disciplinas td on td.turma_id = i.turma_id
left join av  on av.aluno_id = i.aluno_id and av.turma_id = i.turma_id
             and av.disciplina_codigo = td.disciplina_codigo
left join rec on rec.aluno_id = i.aluno_id and rec.disciplina_codigo = td.disciplina_codigo
left join ac  on ac.aluno_id = i.aluno_id and ac.disciplina_codigo = td.disciplina_codigo
left join mo  on mo.aluno_id = i.aluno_id and mo.turma_id = i.turma_id
             and mo.disciplina_codigo = td.disciplina_codigo;

create or replace view public.cdados_v_disciplinas_resumo
with (security_invoker = true) as
select
  d.codigo, d.nome, d.nome_curto, d.carga_horaria, d.ordem, d.ativa,
  coalesce(t.turmas, 0) as turmas,
  coalesce(s.alunos, 0) as alunos,
  s.media_acad,
  coalesce(s.aprovados, 0) as aprovados,
  coalesce(s.reprovados, 0) as reprovados,
  coalesce(s.pendentes, 0) as pendentes
from public.cdados_disciplinas d
left join (
  select disciplina_codigo, count(distinct turma_id)::int as turmas
    from public.cdados_v_turma_disciplinas group by disciplina_codigo
) t on t.disciplina_codigo = d.codigo
left join (
  select disciplina_codigo,
         count(distinct aluno_id)::int as alunos,
         round(avg(media_final), 2) as media_acad,
         (count(*) filter (where media_final >= 7))::int as aprovados,
         (count(*) filter (where media_final < 7))::int as reprovados,
         (count(*) filter (where pendente))::int as pendentes
    from public.cdados_academico_notas group by disciplina_codigo
) s on s.disciplina_codigo = d.codigo;

create view public.cdados_v_turmas_resumo
with (security_invoker = true) as
select t.id, t.periodo, t.numero, count(i.aluno_id)::int as inscritos
from public.cdados_turmas t
left join public.cdados_inscricoes i on i.turma_id = t.id
group by t.id, t.periodo, t.numero;

-- Tudo o que a matriz de uma turma precisa, em uma chamada. Roda como quem chama (RLS vale).
create function public.cdados_matriz_turma(p_turma text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with ins as (
    select aluno_id, situacao from public.cdados_inscricoes where turma_id = p_turma
  ), discs as (
    select * from public.cdados_v_turma_disciplinas where turma_id = p_turma
  )
  select jsonb_build_object(
    'disciplinas', coalesce((select jsonb_agg(to_jsonb(d) order by d.ordem) from discs d), '[]'::jsonb),
    'linhas', coalesce((select jsonb_agg(to_jsonb(m)) from public.cdados_v_matriz m
                         where m.turma_id = p_turma), '[]'::jsonb),
    'inscricoes', coalesce((select jsonb_agg(to_jsonb(i)) from ins i), '[]'::jsonb),
    'alunos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'nome', a.nome, 'tipo', a.tipo, 'whatsapp', a.whatsapp,
        'ultimo_acesso_seg', ac.ultimo_acesso_seg, 'ultimo_acesso_raw', ac.ultimo_acesso_raw,
        'ultimo_acesso_turma', ac.turma_id))
        from public.cdados_alunos a
        left join public.cdados_v_aluno_acesso ac on ac.aluno_id = a.id
       where a.id in (select aluno_id from ins)), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(to_jsonb(h)) from public.cdados_v_historico h
       where h.aluno_id in (select aluno_id from ins)
         and h.disciplina_codigo in (select disciplina_codigo from discs)), '[]'::jsonb),
    'regras', (select r.config from public.cdados_regras r where r.ativa limit 1)
  )
$$;

revoke all on public.cdados_v_turmas_resumo from anon;
revoke all on function public.cdados_matriz_turma(text) from public, anon;
grant execute on function public.cdados_matriz_turma(text) to authenticated, service_role;
