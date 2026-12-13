import { type EntradaRelatorioRfn, mediasMoodle } from "@cdados/core";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { listar, useCarga } from "../lib/dados";
import { fmtDecorrido, fmtNota } from "../lib/formato";
import { notaBaixa } from "../lib/matriz";
import type { AlunoResumo } from "../lib/tipos";
import { CadastroAlunos } from "./alunos/CadastroAlunos";

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export const carregarAlunos = () =>
  listar<AlunoResumo>("cdados_v_alunos_resumo", { ordem: ["nome", "id"] });

/** Média do Moodle de cada aluno (melhor nota por disciplina nos cursos regulares). */
export async function carregarMediasMoodle() {
  const [cursos, notas, disciplinas] = await Promise.all([
    listar<EntradaRelatorioRfn["cursosMoodle"][number]>("cdados_moodle_cursos", {
      colunas: "id_curso,turma_id,disciplina_codigo,recuperacao",
      ordem: ["id_curso"],
    }),
    listar<EntradaRelatorioRfn["notasMoodle"][number]>("cdados_moodle_notas", {
      colunas: "id_curso,aluno_id,nota_0_10,email",
      ordem: ["id_curso", "email"],
      filtro: (q) => q.not("aluno_id", "is", null).not("nota_0_10", "is", null),
    }),
    listar<EntradaRelatorioRfn["disciplinas"][number]>("cdados_disciplinas", {
      colunas: "codigo,nome,equivalente_a",
      ordem: ["codigo"],
    }),
  ]);
  return mediasMoodle(cursos, notas, disciplinas);
}

export function Alunos() {
  const moodle = useCarga("medias-moodle", carregarMediasMoodle);
  const [busca, setBusca] = useState("");
  const [turma, setTurma] = useState("");
  const [situacao, setSituacao] = useState<"todos" | "ativos" | "desistentes">("todos");
  const [tipo, setTipo] = useState("");

  const [cadastrando, setCadastrando] = useState(false);
  const [versao, setVersao] = useState(0);

  const carga = useCarga("alunos", carregarAlunos, versao);

  const turmas = useMemo(
    () => [...new Set((carga.dados ?? []).flatMap((a) => a.turmas))].sort().reverse(),
    [carga.dados],
  );

  const filtrados = useMemo(() => {
    const termo = semAcento(busca.trim());
    return (carga.dados ?? []).filter((a) => {
      if (termo && !semAcento(`${a.nome} ${a.email ?? ""}`).includes(termo)) return false;
      if (turma && !a.turmas.includes(turma)) return false;
      if (tipo && a.tipo !== tipo) return false;
      if (situacao === "ativos" && a.desistente) return false;
      if (situacao === "desistentes" && !a.desistente) return false;
      return true;
    });
  }, [carga.dados, busca, turma, tipo, situacao]);

  if (carga.erro) return <p className="erro">{carga.erro}</p>;

  return (
    <>
      <div className="cabecalho">
        <h1>Alunos</h1>
        {!cadastrando && (
          <button type="button" onClick={() => setCadastrando(true)}>
            ＋ Cadastrar alunos
          </button>
        )}
      </div>
      {cadastrando && (
        <CadastroAlunos
          aoSalvar={() => setVersao((v) => v + 1)}
          aoFechar={() => setCadastrando(false)}
        />
      )}
      <div className="barra">
        <input
          type="search"
          placeholder="Buscar por nome ou e-mail…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <select value={turma} onChange={(e) => setTurma(e.target.value)}>
          <option value="">Todas as turmas</option>
          {turmas.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select value={situacao} onChange={(e) => setSituacao(e.target.value as typeof situacao)}>
          <option value="todos">Todas as situações</option>
          <option value="ativos">Ativos</option>
          <option value="desistentes">Desistentes</option>
        </select>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos os tipos</option>
          <option value="Comum">Comum</option>
          <option value="Servidor">Servidor</option>
        </select>
        <span className="resumo">
          {carga.carregando
            ? "Carregando…"
            : `${filtrados.length} de ${carga.dados?.length ?? 0} alunos`}
        </span>
      </div>

      <div className="rolagem">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome</th>
              <th>E-mail</th>
              <th>Turmas</th>
              <th className="num">Média acad.</th>
              <th
                className="num"
                title="Melhor nota de cada disciplina nos cursos do Moodle (sem a recuperação final), em média"
              >
                Média Moodle
              </th>
              <th className="num">Aprov.</th>
              <th className="num">Reprov.</th>
              <th className="num">Pend.</th>
              <th>Último acesso</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((a) => (
              <tr key={a.id} className={a.desistente ? "desistente" : undefined}>
                <td>
                  <Link to={`/alunos/${a.id}`}>{a.nome}</Link>
                  {a.tipo === "Servidor" && <span className="selo">Servidor</span>}
                  {a.desistente && <span className="selo">Desistente</span>}
                </td>
                <td>{a.email ? <a href={`mailto:${a.email}`}>{a.email}</a> : "—"}</td>
                <td>
                  {a.turmas.map((t) => (
                    <Link key={t} className="selo" to={`/acompanhamento/${t}`}>
                      {t}
                    </Link>
                  ))}
                </td>
                <td className={`num ${notaBaixa(a.media_acad) ? "baixa" : ""}`}>
                  {fmtNota(a.media_acad)}
                </td>
                <td
                  className={`num ${notaBaixa(moodle.dados?.get(a.id)?.media ?? null) ? "baixa" : ""}`}
                  title={
                    moodle.dados?.get(a.id)
                      ? `Média de ${moodle.dados.get(a.id)?.disciplinas} disciplina(s) no Moodle`
                      : undefined
                  }
                >
                  {moodle.carregando && !moodle.dados
                    ? "…"
                    : fmtNota(moodle.dados?.get(a.id)?.media ?? null)}
                </td>
                <td className="num">{a.aprovadas || ""}</td>
                <td className="num">{a.reprovadas || ""}</td>
                <td className="num">{a.pendentes || ""}</td>
                <td
                  title={
                    a.ultimo_acesso_raw
                      ? `${a.ultimo_acesso_turma}: ${a.ultimo_acesso_raw}`
                      : undefined
                  }
                >
                  {a.ultimo_acesso_seg === null ? "—" : fmtDecorrido(a.ultimo_acesso_seg)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
