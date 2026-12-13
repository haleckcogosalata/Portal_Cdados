/**
 * Alunos de uma turma (cdados_inscricoes). O aluno é um só no sistema (cdados_alunos): inscrever
 * aqui não cria cópia; ele aparece na tela Alunos com esta turma na lista dele.
 */
import { type FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { listar, useCarga } from "../../lib/dados";
import { supabase } from "../../lib/supabase";
import type { AlunoResumo, Inscricao } from "../../lib/tipos";
import { carregarAlunos } from "../Alunos";
import { nomeDaTurma, type TurmaCadastro } from "./comum";

/** Mesma lista da edição do aluno; "Ativo" é gravado como vazio. */
const SITUACOES = ["Desistente", "Trancado", "Cancelado"];

type Modo = "buscar" | "turma" | "novo";

function semAcento(t: string): string {
  return t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

const inscricoesDa = (turma: string) =>
  listar<Inscricao>("cdados_inscricoes", {
    ordem: ["aluno_id"],
    filtro: (q) => q.eq("turma_id", turma),
  });

export function AlunosTurma({
  turma,
  turmas,
  aoMudar,
}: {
  turma: TurmaCadastro;
  turmas: TurmaCadastro[];
  aoMudar: () => void;
}) {
  const [versao, setVersao] = useState(0);
  const alunos = useCarga("alunos", carregarAlunos, versao);
  const inscricoes = useCarga(`inscricoes:${turma.id}`, () => inscricoesDa(turma.id), versao);
  const [filtro, setFiltro] = useState("");
  const [modo, setModo] = useState<Modo>("buscar");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const porId = useMemo(() => new Map((alunos.dados ?? []).map((a) => [a.id, a])), [alunos.dados]);
  const inscritos = useMemo(
    () =>
      (inscricoes.dados ?? [])
        .map((i) => ({ i, a: porId.get(i.aluno_id) }))
        .filter((x): x is { i: Inscricao; a: AlunoResumo } => !!x.a)
        .sort((x, y) => x.a.nome.localeCompare(y.a.nome, "pt-BR")),
    [inscricoes.dados, porId],
  );
  const idsInscritos = useMemo(
    () => new Set((inscricoes.dados ?? []).map((i) => i.aluno_id)),
    [inscricoes.dados],
  );
  const visiveis = inscritos.filter(
    ({ a }) => !filtro || semAcento(`${a.nome} ${a.email ?? ""}`).includes(semAcento(filtro)),
  );
  const desistentes = inscritos.filter(({ i }) => /desist/i.test(i.situacao ?? "")).length;

  function atualizar(msg?: string) {
    if (msg) setAviso(msg);
    setVersao((v) => v + 1);
    aoMudar();
  }

  async function executar(acao: () => Promise<string | undefined>) {
    setErro(null);
    setAviso(null);
    setOcupado(true);
    try {
      atualizar(await acao());
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  const inscrever = (ids: string[]) =>
    executar(async () => {
      const novos = ids.filter((id) => !idsInscritos.has(id));
      if (novos.length === 0) return "Os selecionados já estavam na turma.";
      const { error } = await supabase.from("cdados_inscricoes").upsert(
        novos.map((id) => ({ aluno_id: id, turma_id: turma.id })),
        { onConflict: "aluno_id,turma_id", ignoreDuplicates: true },
      );
      if (error) throw new Error(error.message);
      return `${novos.length} aluno(s) inscrito(s) em ${nomeDaTurma(turma)}.`;
    });

  const mudarSituacao = (alunoId: string, situacao: string) =>
    executar(async () => {
      const { error } = await supabase
        .from("cdados_inscricoes")
        .update({ situacao: situacao || null })
        .eq("aluno_id", alunoId)
        .eq("turma_id", turma.id);
      if (error) throw new Error(error.message);
      return undefined;
    });

  const tirar = (a: AlunoResumo) => {
    const ok = window.confirm(
      `Tirar ${a.nome} de ${nomeDaTurma(turma)}?\n\nO cadastro do aluno continua (tela Alunos). ` +
        "Se ele ainda estiver nos cursos desta turma no Moodle, a próxima coleta o inscreve de novo; " +
        "para quem saiu do curso, prefira marcar a situação como Desistente ou Cancelado.",
    );
    if (!ok) return;
    executar(async () => {
      const { error } = await supabase
        .from("cdados_inscricoes")
        .delete()
        .eq("aluno_id", a.id)
        .eq("turma_id", turma.id);
      if (error) throw new Error(error.message);
      return `${a.nome} saiu da turma.`;
    });
  };

  if (alunos.erro || inscricoes.erro)
    return <p className="erro">{alunos.erro ?? inscricoes.erro}</p>;
  if (!alunos.dados || !inscricoes.dados) return <p>Carregando alunos…</p>;

  return (
    <div className="turma-alunos">
      <section className="cartao painel-cadastro">
        <div className="cabecalho">
          <h2>Adicionar alunos</h2>
          <div className="segmentos" role="tablist">
            {(
              [
                ["buscar", "Buscar cadastrados"],
                ["turma", "Trazer de outra turma"],
                ["novo", "Aluno novo"],
              ] as [Modo, string][]
            ).map(([m, r]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={modo === m}
                className={modo === m ? "ativo" : undefined}
                onClick={() => setModo(m)}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        {modo === "buscar" && (
          <BuscarAlunos
            alunos={alunos.dados}
            inscritos={idsInscritos}
            ocupado={ocupado}
            aoInscrever={inscrever}
          />
        )}
        {modo === "turma" && (
          <TrazerDeTurma
            turma={turma}
            turmas={turmas}
            porId={porId}
            inscritos={idsInscritos}
            ocupado={ocupado}
            aoInscrever={inscrever}
          />
        )}
        {modo === "novo" && <AlunoNovo turma={turma} ocupado={ocupado} executar={executar} />}
      </section>

      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="aviso-robo">{aviso}</p>}

      <div className="barra">
        <h2 className="turma-subtitulo">
          {inscritos.length} aluno(s) na turma
          {desistentes > 0 && <span className="resumo"> · {desistentes} desistente(s)</span>}
        </h2>
        <input
          type="search"
          placeholder="Filtrar por nome ou e-mail…"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
        />
      </div>
      {inscritos.length === 0 ? (
        <div className="cartao">Nenhum aluno nesta turma ainda.</div>
      ) : (
        <div className="rolagem simples">
          <table className="lista-tabela">
            <thead>
              <tr>
                <th>Aluno</th>
                <th>E-mail</th>
                <th>Situação nesta turma</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visiveis.map(({ i, a }) => {
                const atual = i.situacao ?? "";
                const opcoes =
                  atual && !SITUACOES.includes(atual) ? [...SITUACOES, atual] : SITUACOES;
                return (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/alunos/${a.id}`}>{a.nome}</Link>
                      {a.tipo === "Servidor" && <span className="selo">Servidor</span>}
                    </td>
                    <td>{a.email ?? <span className="falta">—</span>}</td>
                    <td>
                      <select
                        value={atual}
                        disabled={ocupado}
                        onChange={(e) => mudarSituacao(a.id, e.target.value)}
                      >
                        <option value="">Ativo</option>
                        {opcoes.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="acoes-linha">
                      <button type="button" className="link perigo" onClick={() => tirar(a)}>
                        Tirar da turma
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BuscarAlunos({
  alunos,
  inscritos,
  ocupado,
  aoInscrever,
}: {
  alunos: AlunoResumo[];
  inscritos: Set<string>;
  ocupado: boolean;
  aoInscrever: (ids: string[]) => void;
}) {
  const [busca, setBusca] = useState("");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const termo = semAcento(busca.trim());
  const resultados =
    termo.length < 2
      ? []
      : alunos
          .filter((a) => !inscritos.has(a.id))
          .filter((a) => semAcento(`${a.nome} ${a.email ?? ""}`).includes(termo))
          .slice(0, 40);

  function alternar(id: string) {
    setMarcados((m) => {
      const novo = new Set(m);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  return (
    <div className="turma-busca">
      <input
        type="search"
        placeholder="Digite parte do nome ou do e-mail (mín. 2 letras)…"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      {termo.length >= 2 && resultados.length === 0 && (
        <p className="resumo">
          Ninguém encontrado fora da turma. Se for alguém que nunca foi cadastrado, use “Aluno
          novo”.
        </p>
      )}
      {resultados.length > 0 && (
        <ul className="turma-resultados">
          {resultados.map((a) => (
            <li key={a.id}>
              <label className="opcao">
                <input
                  type="checkbox"
                  checked={marcados.has(a.id)}
                  onChange={() => alternar(a.id)}
                />
                <span>
                  {a.nome}
                  <small>
                    {a.email ?? "sem e-mail"}
                    {a.turmas.length > 0 && ` · já esteve em ${a.turmas.join(", ")}`}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {marcados.size > 0 && (
        <button
          type="button"
          disabled={ocupado}
          onClick={() => {
            aoInscrever([...marcados]);
            setMarcados(new Set());
          }}
        >
          Inscrever {marcados.size} selecionado(s)
        </button>
      )}
    </div>
  );
}

function TrazerDeTurma({
  turma,
  turmas,
  porId,
  inscritos,
  ocupado,
  aoInscrever,
}: {
  turma: TurmaCadastro;
  turmas: TurmaCadastro[];
  porId: Map<string, AlunoResumo>;
  inscritos: Set<string>;
  ocupado: boolean;
  aoInscrever: (ids: string[]) => void;
}) {
  const outras = turmas.filter((t) => t.id !== turma.id && t.inscritos > 0);
  const [origem, setOrigem] = useState(outras[0]?.id ?? "");
  const [semDesistentes, setSemDesistentes] = useState(true);
  const [marcados, setMarcados] = useState<Set<string> | null>(null);
  const fonte = useCarga(`inscricoes:${origem}`, () =>
    origem ? inscricoesDa(origem) : Promise.resolve([]),
  );

  const candidatos = (fonte.dados ?? [])
    .filter((i) => !inscritos.has(i.aluno_id) && porId.has(i.aluno_id))
    .filter((i) => !semDesistentes || !/desist|cancel/i.test(i.situacao ?? ""))
    .map((i) => ({ i, a: porId.get(i.aluno_id) as AlunoResumo }))
    .sort((x, y) => x.a.nome.localeCompare(y.a.nome, "pt-BR"));
  // Por padrão todos marcados; o usuário desmarca quem não vem.
  const selecionados = marcados ?? new Set(candidatos.map((c) => c.a.id));

  function alternar(id: string) {
    const novo = new Set(selecionados);
    if (novo.has(id)) novo.delete(id);
    else novo.add(id);
    setMarcados(novo);
  }

  if (outras.length === 0) return <p className="resumo">Nenhuma outra turma com alunos.</p>;

  return (
    <div className="turma-busca">
      <div className="barra">
        <label className="opcao">
          Turma de origem
          <select
            value={origem}
            onChange={(e) => {
              setOrigem(e.target.value);
              setMarcados(null);
            }}
          >
            {outras.map((t) => (
              <option key={t.id} value={t.id}>
                {nomeDaTurma(t)} · {t.inscritos} aluno(s)
              </option>
            ))}
          </select>
        </label>
        <label className="opcao">
          <input
            type="checkbox"
            checked={semDesistentes}
            onChange={(e) => {
              setSemDesistentes(e.target.checked);
              setMarcados(null);
            }}
          />
          Sem desistentes e cancelados
        </label>
        <button type="button" className="link" onClick={() => setMarcados(new Set())}>
          Desmarcar todos
        </button>
        <button type="button" className="link" onClick={() => setMarcados(null)}>
          Marcar todos
        </button>
      </div>
      {fonte.carregando && <p className="resumo">Carregando…</p>}
      {!fonte.carregando && candidatos.length === 0 && (
        <p className="resumo">Todos os alunos dessa turma já estão nesta (ou foram filtrados).</p>
      )}
      {candidatos.length > 0 && (
        <ul className="turma-resultados colunas">
          {candidatos.map(({ i, a }) => (
            <li key={a.id}>
              <label className="opcao">
                <input
                  type="checkbox"
                  checked={selecionados.has(a.id)}
                  onChange={() => alternar(a.id)}
                />
                <span>
                  {a.nome}
                  {i.situacao && <small>{i.situacao}</small>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {selecionados.size > 0 && candidatos.length > 0 && (
        <button
          type="button"
          disabled={ocupado}
          onClick={() =>
            aoInscrever(candidatos.map((c) => c.a.id).filter((id) => selecionados.has(id)))
          }
        >
          Inscrever {candidatos.filter((c) => selecionados.has(c.a.id)).length} aluno(s) em{" "}
          {nomeDaTurma(turma)}
        </button>
      )}
    </div>
  );
}

function AlunoNovo({
  turma,
  ocupado,
  executar,
}: {
  turma: TurmaCadastro;
  ocupado: boolean;
  executar: (acao: () => Promise<string | undefined>) => Promise<void>;
}) {
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return;
    executar(async () => {
      // Mesma regra do cadastro de alunos: se o nome já existe, usa o cadastro existente.
      const { data, error } = await supabase.rpc("cdados_cadastrar_alunos", {
        p_turma: turma.id,
        p_alunos: [{ nome, email }],
      });
      if (error) throw new Error(error.message);
      setNome("");
      setEmail("");
      const r = data as { criados: number; existentes: number; inscritos: number };
      return r.criados > 0
        ? `${nome.trim()} cadastrado(a) e inscrito(a) na turma.`
        : r.inscritos > 0
          ? `${nome.trim()} já tinha cadastro e foi inscrito(a) na turma.`
          : `${nome.trim()} já estava na turma.`;
    });
  }

  return (
    <form className="campos" onSubmit={enviar}>
      <label>
        Nome completo (como no sistema acadêmico)
        <input value={nome} onChange={(e) => setNome(e.target.value)} />
      </label>
      <label>
        E-mail
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <p className="resumo">
        Se o nome já estiver cadastrado, o aluno existente é usado (não cria duplicado). Para vários
        de uma vez, use Alunos → Cadastrar alunos.
      </p>
      <div>
        <button type="submit" disabled={ocupado || !nome.trim()}>
          Cadastrar e inscrever
        </button>
      </div>
    </form>
  );
}
