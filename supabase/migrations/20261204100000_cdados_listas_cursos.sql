-- CDADOS: listas de cursos do Moodle salvas na Central de coleta (opção "Por curso (lista)").
-- O usuário marca os cursos uma vez, salva com um nome e depois só escolhe a lista.
-- Guarda o NOME do curso, que é o que os robôs usam no filtro.

create table if not exists public.cdados_listas_cursos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 120),
  cursos text[] not null default '{}' check (cardinality(cursos) <= 2000),
  criado_por uuid default auth.uid() references auth.users (id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- Não deixa duas listas com o mesmo nome (sem diferenciar maiúsculas nem espaços nas pontas).
create unique index if not exists cdados_listas_cursos_nome_idx
  on public.cdados_listas_cursos (lower(btrim(nome)));

alter table public.cdados_listas_cursos enable row level security;
revoke all on public.cdados_listas_cursos from anon;
drop policy if exists cdados_listas_cursos_admin on public.cdados_listas_cursos;
create policy cdados_listas_cursos_admin on public.cdados_listas_cursos
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

notify pgrst, 'reload schema';
