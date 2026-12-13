-- CDADOS: views que alimentam as telas (matriz da turma, alunos, disciplinas).
-- Todas com security_invoker: valem as políticas RLS de quem consulta (só administradores).

-- Janelas por oferta (acrescenta fim_disciplina ao final, o que o create or replace permite).
create or replace view public.cdados_v_janelas
with (security_invoker = true) as
select
  turma_id,
  disciplina_codigo,
  min(data_inicio) filter (where tipo not in ('RC', 'FE')) as inicio_disciplina,
  min(data_inicio) filter (where tipo = 'AV') as av_inicio,
  max(data_fim) filter (where tipo = 'AV') as av_fim,
  min(data_inicio) filter (where tipo = 'REC') as rec_inicio,
  max(data_fim) filter (where tipo = 'REC') as rec_fim,
  max(data_fim) filter (where tipo in ('AS', 'AA', 'AV', 'REC')) as fim_disciplina
from public.cdados_cronograma_eventos
where disciplina_codigo is not null
group by turma_id, disciplina_codigo;

-- Disciplinas de cada turma: as que têm curso no Moodle ou aparecem no cronograma.
create view public.cdados_v_turma_disciplinas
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
    order by (d.ordem = 0), d.ordem, j.inicio_disciplina nulls last, t.disciplina_codigo
  )::int as ordem
from (
  select turma_id, disciplina_codigo from public.cdados_moodle_cursos
  where turma_id is not null and disciplina_codigo is not null and not recuperacao
  union
  select turma_id, disciplina_codigo from public.cdados_cronograma_eventos
  where disciplina_codigo is not null
) t
join public.cdados_disciplinas d on d.codigo = t.disciplina_codigo
left join public.cdados_v_janelas j
  on j.turma_id = t.turma_id and j.disciplina_codigo = t.disciplina_codigo;

-- Matriz: um registro por inscrito x disciplina da turma (as colunas da aba Notas_Turma_N).
create view public.cdados_v_matriz
with (security_invoker = true) as
select
  i.turma_id,
  i.aluno_id,
  a.nome as aluno_nome,
  td.disciplina_codigo,
  (select max(n.nota_0_10)
     from public.cdados_moodle_notas n
     join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
    where n.aluno_id = i.aluno_id and c.turma_id = i.turma_id
      and c.disciplina_codigo = td.disciplina_codigo and not c.recuperacao) as moodle_avaliacao,
  (select max(n.nota_0_10)
     from public.cdados_moodle_notas n
     join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
    where n.aluno_id = i.aluno_id
      and c.disciplina_codigo = td.disciplina_codigo and c.recuperacao) as moodle_pos_rec,
  ac.media as acad_media,
  coalesce(ac.pendente, false) as acad_pendente,
  ac.situacao as acad_situacao,
  mo.ultimo_acesso_seg,
  mo.ultimo_acesso_raw,
  (mo.id_curso is not null or exists (
     select 1 from public.cdados_moodle_notas n
     join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
    where n.aluno_id = i.aluno_id and c.turma_id = i.turma_id
      and c.disciplina_codigo = td.disciplina_codigo and not c.recuperacao)) as inscrito_moodle
from public.cdados_inscricoes i
join public.cdados_alunos a on a.id = i.aluno_id
join public.cdados_v_turma_disciplinas td on td.turma_id = i.turma_id
left join lateral (
  select max(an.media_final) as media,
         bool_or(an.pendente) as pendente,
         (array_agg(an.situacao order by an.media_final desc nulls last))[1] as situacao
    from public.cdados_academico_notas an
   where an.aluno_id = i.aluno_id and an.disciplina_codigo = td.disciplina_codigo
) ac on true
left join lateral (
  select p.id_curso, p.ultimo_acesso_seg, p.ultimo_acesso_raw
    from public.cdados_moodle_participantes p
    join public.cdados_moodle_cursos c on c.id_curso = p.id_curso
   where p.aluno_id = i.aluno_id and c.turma_id = i.turma_id
     and c.disciplina_codigo = td.disciplina_codigo and not c.recuperacao
   order by p.ultimo_acesso_seg nulls last
   limit 1
) mo on true;

-- Histórico do aluno por disciplina e turma ("RECUPERAÇÃO" para os cursos de recuperação).
create view public.cdados_v_historico
with (security_invoker = true) as
select
  n.aluno_id,
  c.disciplina_codigo,
  case when c.recuperacao then 'RECUPERAÇÃO' else c.turma_id end as turma,
  max(n.nota_0_10) as nota
from public.cdados_moodle_notas n
join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
where n.aluno_id is not null and c.disciplina_codigo is not null
group by n.aluno_id, c.disciplina_codigo, case when c.recuperacao then 'RECUPERAÇÃO' else c.turma_id end;

-- Último acesso geral ao Moodle (o menor tempo decorrido entre todos os cursos).
create view public.cdados_v_aluno_acesso
with (security_invoker = true) as
select distinct on (p.aluno_id)
  p.aluno_id,
  p.ultimo_acesso_seg,
  p.ultimo_acesso_raw,
  c.turma_id
from public.cdados_moodle_participantes p
join public.cdados_moodle_cursos c on c.id_curso = p.id_curso
where p.aluno_id is not null and p.ultimo_acesso_seg is not null
order by p.aluno_id, p.ultimo_acesso_seg;

create view public.cdados_v_alunos_resumo
with (security_invoker = true) as
select
  a.id, a.nome, a.email, a.whatsapp, a.cidade, a.uf, a.formacao, a.tipo,
  coalesce((select array_agg(i.turma_id order by i.turma_id)
              from public.cdados_inscricoes i where i.aluno_id = a.id), '{}') as turmas,
  exists (select 1 from public.cdados_inscricoes i
           where i.aluno_id = a.id and i.situacao ilike '%desistente%') as desistente,
  (select round(avg(an.media_final), 2) from public.cdados_academico_notas an
    where an.aluno_id = a.id and an.media_final is not null) as media_acad,
  (select count(*) from public.cdados_academico_notas an
    where an.aluno_id = a.id and an.media_final >= 7)::int as aprovadas,
  (select count(*) from public.cdados_academico_notas an
    where an.aluno_id = a.id and an.media_final < 7)::int as reprovadas,
  (select count(*) from public.cdados_academico_notas an
    where an.aluno_id = a.id and an.pendente)::int as pendentes,
  ac.ultimo_acesso_seg,
  ac.ultimo_acesso_raw,
  ac.turma_id as ultimo_acesso_turma
from public.cdados_alunos a
left join public.cdados_v_aluno_acesso ac on ac.aluno_id = a.id;

create view public.cdados_v_disciplinas_resumo
with (security_invoker = true) as
select
  d.codigo, d.nome, d.nome_curto, d.carga_horaria, d.ordem, d.ativa,
  (select count(distinct td.turma_id) from public.cdados_v_turma_disciplinas td
    where td.disciplina_codigo = d.codigo)::int as turmas,
  (select count(distinct an.aluno_id) from public.cdados_academico_notas an
    where an.disciplina_codigo = d.codigo)::int as alunos,
  (select round(avg(an.media_final), 2) from public.cdados_academico_notas an
    where an.disciplina_codigo = d.codigo and an.media_final is not null) as media_acad,
  (select count(*) from public.cdados_academico_notas an
    where an.disciplina_codigo = d.codigo and an.media_final >= 7)::int as aprovados,
  (select count(*) from public.cdados_academico_notas an
    where an.disciplina_codigo = d.codigo and an.media_final < 7)::int as reprovados,
  (select count(*) from public.cdados_academico_notas an
    where an.disciplina_codigo = d.codigo and an.pendente)::int as pendentes
from public.cdados_disciplinas d;

revoke all on
  public.cdados_v_turma_disciplinas, public.cdados_v_matriz, public.cdados_v_historico,
  public.cdados_v_aluno_acesso, public.cdados_v_alunos_resumo, public.cdados_v_disciplinas_resumo
from anon;

-- Ordem das disciplinas do currículo atual (a mesma das abas da planilha de controle).
update public.cdados_disciplinas d set ordem = o.n
from (values ('AEBC1',1),('LPRC2',2),('BDRC2',3),('IBBC1',4),('ICDC2',5),('ARQC2',6),('APMC2',7),
             ('GGDC2',8),('RNDC2',9),('PGBC1',10),('GICC2',11),('VCPC2',12),('PIAC2',13),
             ('ENSC2',14),('MLOC2',15),('PLNC2',16),('PROC2',17)) o(codigo, n)
where d.codigo = o.codigo;
