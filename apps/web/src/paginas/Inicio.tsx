import { Link } from "react-router-dom";
import { useCarga } from "../lib/dados";
import { supabase } from "../lib/supabase";

const TABELAS = [
  ["cdados_turmas", "Turmas", "/turmas"],
  ["cdados_alunos", "Alunos", "/alunos"],
  ["cdados_disciplinas", "Disciplinas", "/disciplinas"],
  ["cdados_moodle_cursos", "Cursos do Moodle", null],
  ["cdados_moodle_notas", "Notas do Moodle", null],
  ["cdados_academico_notas", "Notas do acadêmico", null],
  ["cdados_academico_falhas", "Falhas do robô acadêmico", null],
  ["cdados_cronograma_eventos", "Eventos do cronograma", null],
] as const;

export function Inicio() {
  const contagens = useCarga("inicio", async () => {
    const pares = await Promise.all(
      TABELAS.map(async ([tabela]) => {
        const { count, error } = await supabase
          .from(tabela)
          .select("*", { count: "exact", head: true });
        if (error) throw new Error(error.message);
        return [tabela, count ?? 0] as const;
      }),
    );
    return Object.fromEntries(pares);
  });

  return (
    <>
      <h1>Visão geral</h1>
      {contagens.erro && <p className="erro">{contagens.erro}</p>}
      <section className="grade">
        {TABELAS.map(([tabela, rotulo, rota]) => {
          const conteudo = (
            <>
              <span className="rotulo">{rotulo}</span>
              <strong className="valor">{contagens.dados?.[tabela] ?? "…"}</strong>
            </>
          );
          return rota ? (
            <Link className="cartao link" key={tabela} to={rota}>
              {conteudo}
            </Link>
          ) : (
            <div className="cartao" key={tabela}>
              {conteudo}
            </div>
          );
        })}
      </section>
    </>
  );
}
