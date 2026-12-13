/**
 * Disciplinas de uma turma (cdados_ofertas). A mesma disciplina (mesmo código) pode ter docentes,
 * tutores e curso do Moodle diferentes em cada turma: tudo aqui vale só para esta turma.
 * O catálogo de disciplinas (código, nome, carga horária) continua na tela Disciplinas.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { carregarEquipe } from "../../lib/cadastros";
import { useCarga } from "../../lib/dados";
import { supabase } from "../../lib/supabase";
import type { Docente, Oferta } from "../../lib/tipos";
import { FormOferta } from "../Docentes";
import { copiarDisciplinas, nomeDaTurma, type TurmaCadastro } from "./comum";

export function DisciplinasTurma({
  turma,
  turmas,
}: {
  turma: TurmaCadastro;
  turmas: TurmaCadastro[];
}) {
  const [versao, setVersao] = useState(0);
  const equipe = useCarga("equipe", carregarEquipe, versao);
  const [editando, setEditando] = useState<string | null>(null);
  const [origem, setOrigem] = useState("");
  const [comEquipe, setComEquipe] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const recarregar = () => setVersao((v) => v + 1);

  const dados = equipe.dados;
  const pessoas = useMemo(() => new Map((dados?.docentes ?? []).map((d) => [d.id, d])), [dados]);
  const catalogo = useMemo(
    () => new Map((dados?.disciplinas ?? []).map((d) => [d.codigo, d])),
    [dados],
  );
  const naGrade = useMemo(
    () =>
      new Map(
        (dados?.linhas ?? [])
          .filter((l) => l.turma_id === turma.id && l.disciplina_codigo)
          .map((l) => [l.disciplina_codigo as string, l.posicao]),
      ),
    [dados, turma.id],
  );
  const ofertas = useMemo(
    () =>
      (dados?.ofertas ?? [])
        .filter((o) => o.turma_id === turma.id)
        .sort(
          (a, b) =>
            (naGrade.get(a.disciplina_codigo) ?? 999) - (naGrade.get(b.disciplina_codigo) ?? 999) ||
            a.disciplina_codigo.localeCompare(b.disciplina_codigo),
        ),
    [dados, turma.id, naGrade],
  );
  const turmasComDisciplinas = turmas.filter(
    (t) => t.id !== turma.id && (dados?.ofertas ?? []).some((o) => o.turma_id === t.id),
  );
  const origemEfetiva = origem || turmasComDisciplinas[0]?.id || "";
  const disponiveis = (dados?.disciplinas ?? [])
    .filter((d) => !ofertas.some((o) => o.disciplina_codigo === d.codigo))
    .sort((a, b) => (a.ordem || 999) - (b.ordem || 999) || a.nome.localeCompare(b.nome, "pt-BR"));

  const membros = (o: Oferta, papel: Docente["papel"]) =>
    (dados?.vinculos ?? [])
      .filter((v) => v.turma_id === o.turma_id && v.disciplina_codigo === o.disciplina_codigo)
      .sort((a, b) => a.ordem - b.ordem)
      .map((v) => pessoas.get(v.docente_id))
      .filter((p): p is Docente => p?.papel === papel);

  async function executar(acao: () => Promise<string | undefined>) {
    setErro(null);
    setAviso(null);
    setOcupado(true);
    try {
      const msg = await acao();
      if (msg) setAviso(msg);
      recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  const adicionar = (codigo: string) =>
    executar(async () => {
      const { error } = await supabase
        .from("cdados_ofertas")
        .insert({ turma_id: turma.id, disciplina_codigo: codigo });
      if (error) throw new Error(error.message);
      setEditando(codigo);
      return `${codigo} adicionada. Escolha os docentes e tutores desta turma.`;
    });

  const copiar = () =>
    executar(async () => {
      const n = await copiarDisciplinas(turma.id, origemEfetiva, comEquipe);
      const nome = nomeDaTurma(turmas.find((t) => t.id === origemEfetiva) ?? { id: origemEfetiva });
      return `${n} disciplina(s) de ${nome} conferidas; as que faltavam foram adicionadas${
        comEquipe ? " com a equipe" : ""
      }.`;
    });

  const remover = (o: Oferta) => {
    const naGradeDaTurma = naGrade.has(o.disciplina_codigo);
    const ok = window.confirm(
      `Tirar ${o.disciplina_codigo} desta turma? Os docentes, tutores e o link do Moodle dela nesta turma serão apagados.` +
        (naGradeDaTurma
          ? "\n\nAtenção: ela continua na grade do cronograma; remova a linha lá também para ela sair de Acompanhamento."
          : ""),
    );
    if (!ok) return;
    executar(async () => {
      const { error } = await supabase
        .from("cdados_ofertas")
        .delete()
        .eq("turma_id", turma.id)
        .eq("disciplina_codigo", o.disciplina_codigo);
      if (error) throw new Error(error.message);
      return `${o.disciplina_codigo} saiu da turma.`;
    });
  };

  if (equipe.erro) return <p className="erro">{equipe.erro}</p>;
  if (!dados) return <p>Carregando disciplinas…</p>;

  return (
    <>
      <div className="barra">
        <label className="opcao">
          ＋ Adicionar
          <select
            value=""
            disabled={ocupado}
            onChange={(e) => e.target.value && adicionar(e.target.value)}
          >
            <option value="">disciplina…</option>
            {disponiveis.map((d) => (
              <option key={d.codigo} value={d.codigo}>
                {d.codigo} · {d.nome}
              </option>
            ))}
          </select>
        </label>
        {turmasComDisciplinas.length > 0 && (
          <span className="opcao turma-copiar">
            Copiar de
            <select value={origemEfetiva} onChange={(e) => setOrigem(e.target.value)}>
              {turmasComDisciplinas.map((t) => (
                <option key={t.id} value={t.id}>
                  {nomeDaTurma(t)}
                </option>
              ))}
            </select>
            <label className="opcao">
              <input
                type="checkbox"
                checked={comEquipe}
                onChange={(e) => setComEquipe(e.target.checked)}
              />
              com docentes e tutores
            </label>
            <button type="button" className="secundario" disabled={ocupado} onClick={copiar}>
              Copiar
            </button>
          </span>
        )}
        <span className="resumo">
          Disciplina nova no curso? Cadastre primeiro em <Link to="/disciplinas">Disciplinas</Link>.
        </span>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="aviso-robo">{aviso}</p>}

      {ofertas.length === 0 ? (
        <div className="cartao">
          Nenhuma disciplina nesta turma ainda. Adicione uma a uma ou copie de uma turma anterior.
        </div>
      ) : (
        <div className="rolagem simples">
          <table className="lista-tabela equipe-tabela">
            <thead>
              <tr>
                <th>Disciplina</th>
                <th className="num">C/h</th>
                <th>Docentes</th>
                <th>Tutores</th>
                <th>Moodle</th>
                <th>Cronograma</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ofertas.map((o) => {
                const d = catalogo.get(o.disciplina_codigo);
                if (editando === o.disciplina_codigo) {
                  return (
                    <tr key={o.disciplina_codigo}>
                      <td colSpan={7}>
                        <FormOferta
                          oferta={o}
                          nome={d?.nome ?? o.disciplina_codigo}
                          docentes={membros(o, "docente")}
                          tutores={membros(o, "tutor")}
                          todas={dados.docentes}
                          aoSalvar={() => {
                            setEditando(null);
                            recarregar();
                          }}
                          aoFechar={() => setEditando(null)}
                        />
                      </td>
                    </tr>
                  );
                }
                const docs = membros(o, "docente");
                const tuts = membros(o, "tutor");
                const url = o.moodle_id_curso
                  ? `https://moodle.utfpr.edu.br/course/view.php?id=${o.moodle_id_curso}`
                  : o.moodle_url;
                return (
                  <tr key={o.disciplina_codigo}>
                    <td>
                      <Link to={`/disciplinas/${o.disciplina_codigo}`}>
                        <strong>{o.disciplina_codigo}</strong>
                      </Link>{" "}
                      {d?.nome}
                    </td>
                    <td className="num">{d?.carga_horaria ? `${d.carga_horaria}h` : ""}</td>
                    <td>{docs.length ? docs.map((p) => p.nome).join(", ") : <Falta />}</td>
                    <td>{tuts.length ? tuts.map((p) => p.nome).join(", ") : <Falta />}</td>
                    <td>
                      {url ? (
                        <a href={url} target="_blank" rel="noreferrer" title={o.nome_moodle ?? ""}>
                          abrir ↗
                        </a>
                      ) : (
                        <Falta texto="sem link" />
                      )}
                    </td>
                    <td>
                      {naGrade.has(o.disciplina_codigo) ? (
                        "na grade"
                      ) : (
                        <Link to={`/cronograma/${turma.id}`} className="falta">
                          fora da grade
                        </Link>
                      )}
                    </td>
                    <td className="acoes-linha">
                      <button
                        type="button"
                        className="link"
                        onClick={() => setEditando(o.disciplina_codigo)}
                      >
                        Editar
                      </button>
                      <button type="button" className="link perigo" onClick={() => remover(o)}>
                        Tirar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="resumo">
        “Editar” muda docentes, tutores, link do Moodle e grupo de WhatsApp só desta turma. As
        mesmas informações aparecem em Docentes e tutores → Por disciplina.
      </p>
    </>
  );
}

function Falta({ texto = "—" }: { texto?: string }) {
  return <span className="falta">{texto}</span>;
}
