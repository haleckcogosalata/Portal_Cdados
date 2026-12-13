/**
 * Turmas (cadastro): criar a turma e alimentar o que pertence a ela (disciplinas, equipe de cada
 * disciplina nesta turma e alunos). As telas Acompanhamento, Alunos, Disciplinas e Docentes mostram
 * os mesmos dados (as mesmas tabelas), com foco em consulta e acompanhamento.
 */
import { type FormEvent, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useCarga } from "../../lib/dados";
import { fmtData } from "../../lib/formato";
import { supabase } from "../../lib/supabase";
import { AlunosTurma } from "./AlunosTurma";
import {
  carregarTurmasCadastro,
  copiarDisciplinas,
  FORMATO_ID,
  nomeDaTurma,
  nomeSugerido,
  type TurmaCadastro,
} from "./comum";
import { DisciplinasTurma } from "./DisciplinasTurma";

const NOVA = "nova";
type Aba = "dados" | "disciplinas" | "alunos";
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: "dados", rotulo: "Dados da turma" },
  { id: "disciplinas", rotulo: "Disciplinas" },
  { id: "alunos", rotulo: "Alunos" },
];

export function CadastroTurmas() {
  const { turmaId, aba } = useParams();
  const navigate = useNavigate();
  const [versao, setVersao] = useState(0);
  const turmas = useCarga("turmas-cadastro", carregarTurmasCadastro, versao);
  const recarregar = () => setVersao((v) => v + 1);

  if (turmas.erro) return <p className="erro">{turmas.erro}</p>;
  if (!turmas.dados) return <p>Carregando turmas…</p>;
  const lista = turmas.dados;
  if (!turmaId) return <Navigate to={`/turmas/${lista[0]?.id ?? NOVA}`} replace />;
  const turma = lista.find((t) => t.id === turmaId) ?? null;
  const abaAtual: Aba = ABAS.some((a) => a.id === aba) ? (aba as Aba) : "dados";

  return (
    <>
      <div className="cabecalho">
        <h1>Turmas</h1>
        <select
          value={turmaId === NOVA ? NOVA : (turma?.id ?? "")}
          onChange={(e) => navigate(`/turmas/${e.target.value}/${abaAtual}`)}
          title={turma ? `Identificador no Moodle: ${turma.id}` : undefined}
        >
          {lista.map((t) => (
            <option key={t.id} value={t.id}>
              {nomeDaTurma(t)} · {t.inscritos} aluno(s)
            </option>
          ))}
          <option value={NOVA}>＋ Nova turma…</option>
        </select>
        <span className="resumo">Cadastro da turma: disciplinas, professores e alunos.</span>
      </div>

      {turmaId === NOVA ? (
        <NovaTurma
          turmas={lista}
          aoCriar={(id) => {
            recarregar();
            navigate(`/turmas/${id}/disciplinas`);
          }}
        />
      ) : !turma ? (
        <p className="erro">Turma {turmaId} não encontrada.</p>
      ) : (
        <>
          <div className="segmentos" role="tablist">
            {ABAS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="tab"
                aria-selected={abaAtual === a.id}
                className={abaAtual === a.id ? "ativo" : undefined}
                onClick={() => navigate(`/turmas/${turma.id}/${a.id}`)}
              >
                {a.rotulo}
                {a.id === "alunos" && ` (${turma.inscritos})`}
              </button>
            ))}
          </div>
          {abaAtual === "dados" && (
            <DadosTurma key={turma.id} turma={turma} turmas={lista} aoSalvar={recarregar} />
          )}
          {abaAtual === "disciplinas" && (
            <DisciplinasTurma key={turma.id} turma={turma} turmas={lista} />
          )}
          {abaAtual === "alunos" && (
            <AlunosTurma key={turma.id} turma={turma} turmas={lista} aoMudar={recarregar} />
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Nova turma
// ---------------------------------------------------------------------------

function NovaTurma({
  turmas,
  aoCriar,
}: {
  turmas: TurmaCadastro[];
  aoCriar: (id: string) => void;
}) {
  const [id, setId] = useState("");
  const [nome, setNome] = useState("");
  const [nomeMexido, setNomeMexido] = useState(false);
  const comDisciplinas = turmas.filter((t) => t.numero !== null);
  const [origem, setOrigem] = useState(comDisciplinas[0]?.id ?? "");
  const [comEquipe, setComEquipe] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const alvo = id.trim();
  const nomeFinal = nomeMexido ? nome : nomeSugerido(alvo);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const m = alvo.match(/^(\d{4}_\d+)(?:_turma_(\d+))?$/);
    if (!m || !FORMATO_ID.test(alvo))
      return setErro("Use o identificador dos cursos no Moodle, no formato 2027_1_turma_10.");
    if (turmas.some((t) => t.id === alvo)) return setErro(`A turma ${alvo} já existe.`);
    setEnviando(true);
    try {
      const { error } = await supabase.from("cdados_turmas").insert({
        id: alvo,
        periodo: m[1],
        numero: m[2] ? Number(m[2]) : null,
        nome: nomeFinal.trim() || null,
      });
      if (error) throw new Error(error.message);
      if (origem) await copiarDisciplinas(alvo, origem, comEquipe);
      aoCriar(alvo);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="cartao painel-cadastro" onSubmit={criar}>
      <div className="cabecalho">
        <h2>Nova turma</h2>
      </div>
      <div className="campos">
        <label>
          Identificador (como nos cursos do Moodle)
          <input value={id} onChange={(e) => setId(e.target.value)} placeholder="2027_1_turma_10" />
        </label>
        <label>
          Nome exibido
          <input
            value={nomeFinal}
            onChange={(e) => {
              setNome(e.target.value);
              setNomeMexido(true);
            }}
            placeholder="2027-1 - TURMA 10"
          />
        </label>
        <label>
          Copiar as disciplinas de
          <select value={origem} onChange={(e) => setOrigem(e.target.value)}>
            <option value="">— não copiar (começar sem disciplinas) —</option>
            {comDisciplinas.map((t) => (
              <option key={t.id} value={t.id}>
                {nomeDaTurma(t)}
              </option>
            ))}
          </select>
        </label>
        {origem && (
          <label className="opcao">
            <input
              type="checkbox"
              checked={comEquipe}
              onChange={(e) => setComEquipe(e.target.checked)}
            />
            Copiar também os docentes e tutores de cada disciplina
          </label>
        )}
        <p className="resumo">
          O identificador liga a turma aos cursos do Moodle: os cursos desta turma devem terminar
          com <code>({alvo || "2027_1_turma_10"})</code>, por exemplo “Arquitetura de Dados (
          {alvo || "2027_1_turma_10"})”. Ele não pode ser mudado depois; o nome exibido pode. Os
          links do Moodle não são copiados (cada turma tem os seus cursos): cadastre-os na aba
          Disciplinas quando os cursos existirem. O cronograma é montado depois, na aba Cronograma.
        </p>
      </div>
      {erro && <p className="erro">{erro}</p>}
      <div>
        <button type="submit" disabled={enviando}>
          {enviando ? "Criando…" : "Criar turma"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Dados da turma
// ---------------------------------------------------------------------------

function DadosTurma({
  turma,
  turmas,
  aoSalvar,
}: {
  turma: TurmaCadastro;
  turmas: TurmaCadastro[];
  aoSalvar: () => void;
}) {
  const [nome, setNome] = useState(turma.nome ?? "");
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const dona = turma.cronograma_de ? turmas.find((t) => t.id === turma.cronograma_de) : null;
  const espelhos = turmas.filter((t) => t.cronograma_de === turma.id);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setMsg(null);
    setEnviando(true);
    const { error } = await supabase
      .from("cdados_turmas")
      .update({ nome: nome.trim().replace(/\s+/g, " ") || null })
      .eq("id", turma.id);
    setEnviando(false);
    if (error) return setErro(error.message);
    setMsg("Nome salvo.");
    aoSalvar();
  }

  return (
    <div className="turma-dados">
      <form className="cartao painel-cadastro" onSubmit={salvar}>
        <div className="cabecalho">
          <h2>Identificação</h2>
        </div>
        <div className="campos">
          <label>
            Nome exibido
            <input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder={nomeSugerido(turma.id)}
            />
          </label>
          <label>
            Identificador no Moodle (não muda)
            <input value={turma.id} disabled />
          </label>
          <p className="resumo">
            Período {turma.periodo}
            {turma.numero ? ` · turma ${turma.numero}` : ""}. Os cursos desta turma no Moodle
            terminam com <code>({turma.id})</code>.
          </p>
        </div>
        {erro && <p className="erro">{erro}</p>}
        {msg && <p className="resumo">{msg}</p>}
        <div>
          <button type="submit" disabled={enviando || nome === (turma.nome ?? "")}>
            {enviando ? "Salvando…" : "Salvar nome"}
          </button>
        </div>
      </form>

      <div className="cartao painel-cadastro">
        <div className="cabecalho">
          <h2>Cronograma</h2>
        </div>
        {turma.cronograma_inicio ? (
          <p>
            Começa em <strong>{fmtData(turma.cronograma_inicio)}</strong> ·{" "}
            {turma.cronograma_semanas} semanas.
            {dona && <> Mesmo cronograma de {nomeDaTurma(dona)}.</>}
            {espelhos.length > 0 && (
              <> Compartilhado com {espelhos.map(nomeDaTurma).join(" e ")}.</>
            )}
          </p>
        ) : (
          <p className="resumo">Esta turma ainda não tem cronograma.</p>
        )}
        <div>
          <Link className="botao-link secundario" to={`/cronograma/${turma.id}`}>
            {turma.cronograma_inicio ? "Abrir cronograma" : "Montar cronograma"}
          </Link>
        </div>
      </div>

      <div className="cartao painel-cadastro">
        <div className="cabecalho">
          <h2>Acompanhamento</h2>
        </div>
        <p>
          {turma.inscritos} aluno(s) inscrito(s).{" "}
          {turma.inscritos > 0 ? (
            <Link to={`/acompanhamento/${turma.id}`}>Ver notas e situação em Acompanhamento</Link>
          ) : (
            "A turma aparece em Acompanhamento assim que tiver alunos."
          )}
        </p>
      </div>
    </div>
  );
}
