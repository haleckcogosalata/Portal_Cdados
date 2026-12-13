-- CDADOS: datas da recuperação FINAL (RFN). A data é o PRAZO FINAL (data limite): a prova fica
-- aberta até ela. (A migração 20261121130000 refaz tudo isto e acrescenta a RFN à Lista de eventos.)
--
-- A recuperação final é universal: uma data vale para todas as turmas. Cada disciplina de cada turma
-- entra na PRIMEIRA recuperação final cuja data é posterior ao fim da sua recuperação regular (REC do
-- cronograma). Disciplinas que ainda não fizeram a REC ficam para uma leva futura. A regra é aplicada
-- na interface (cronograma); aqui fica só o cadastro das datas e uma view com a leva de cada oferta.

create table if not exists public.cdados_recuperacoes_finais (
  id uuid primary key default gen_random_uuid(),
  data date not null unique,
  descricao text,
  criado_em timestamptz not null default now()
);

alter table public.cdados_recuperacoes_finais enable row level security;
revoke all on public.cdados_recuperacoes_finais from anon;
drop policy if exists cdados_recuperacoes_finais_admin on public.cdados_recuperacoes_finais;
create policy cdados_recuperacoes_finais_admin on public.cdados_recuperacoes_finais
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

-- Leva da recuperação final de cada disciplina em cada turma (a primeira data depois da REC).
create or replace view public.cdados_v_recuperacao_final_levas
with (security_invoker = true) as
select
  j.turma_id,
  j.disciplina_codigo,
  j.rec_fim,
  (select min(r.data) from public.cdados_recuperacoes_finais r where r.data > j.rec_fim) as data_rfn
from public.cdados_v_janelas j
where j.rec_fim is not null;

revoke all on public.cdados_v_recuperacao_final_levas from anon;

notify pgrst, 'reload schema';
