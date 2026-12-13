import { type ChangeEvent, type FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { lerAlunosCsv, lerArquivoTexto } from "../../lib/csv";
import { useCarga } from "../../lib/dados";
import { supabase } from "../../lib/supabase";
import { carregarTurmasCadastro, nomeDaTurma } from "../turmas/comum";

const MODELO_CSV = "﻿nome;email\nMARIA DA SILVA;maria@exemplo.com\nJOÃO PEREIRA;joao@exemplo.com\n";

interface Resultado {
  criados: number;
  existentes: number;
  inscritos: number;
  ja_inscritos: number;
  emails_preenchidos: number;
  ignorados: number;
  email_divergente: string[];
}

type Modo = "um" | "lote";

function resumir(r: Resultado, turma: string): string {
  const partes = [
    `${r.criados} aluno(s) novo(s)`,
    `${r.existentes} já cadastrado(s)`,
    `${r.inscritos} inscrito(s) na turma ${turma}`,
  ];
  if (r.ja_inscritos > 0) partes.push(`${r.ja_inscritos} já estavam na turma`);
  if (r.emails_preenchidos > 0) partes.push(`${r.emails_preenchidos} e-mail(s) preenchido(s)`);
  if (r.ignorados > 0) partes.push(`${r.ignorados} ignorado(s)`);
  return `${partes.join(" · ")}.`;
}

export function CadastroAlunos({
  aoSalvar,
  aoFechar,
}: {
  aoSalvar: () => void;
  aoFechar: () => void;
}) {
  const [modo, setModo] = useState<Modo>("um");
  const [turmaSel, setTurmaSel] = useState("");
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [csv, setCsv] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ texto: string; divergentes: string[] } | null>(null);

  const [versaoTurmas, setVersaoTurmas] = useState(0);

  // Turmas novas são criadas na tela Turmas; aqui só as que já existem (sem a falsa "2026_1").
  const turmas = useCarga("turmas-cadastro", carregarTurmasCadastro, versaoTurmas);
  const lista = turmas.dados ?? [];
  const escolhida = turmaSel || lista[0]?.id || "";
  const turma = escolhida;

  const linhas = useMemo(() => lerAlunosCsv(csv), [csv]);
  const validas = linhas.filter((l) => !l.erro);
  const comErro = linhas.length - validas.length;

  async function carregarArquivo(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    e.target.value = "";
    if (!arquivo) return;
    setResultado(null);
    setCsv(await lerArquivoTexto(arquivo));
  }

  async function gravar(alunos: { nome: string; email: string }[]) {
    setErro(null);
    setResultado(null);
    if (!turma) return setErro("Informe a turma.");
    if (alunos.length === 0) return setErro("Nenhum aluno para cadastrar.");

    setEnviando(true);
    const { data, error } = await supabase.rpc("cdados_cadastrar_alunos", {
      p_turma: turma,
      p_alunos: alunos,
    });
    setEnviando(false);
    if (error) return setErro(error.message);
    const r = data as Resultado;
    setResultado({ texto: resumir(r, turma), divergentes: r.email_divergente });
    setVersaoTurmas((v) => v + 1);
    aoSalvar();
    return true;
  }

  async function enviarUm(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return setErro("Informe o nome completo.");
    const ok = await gravar([{ nome, email }]);
    if (ok) {
      setNome("");
      setEmail("");
    }
  }

  async function enviarLote(e: FormEvent) {
    e.preventDefault();
    const ok = await gravar(validas.map((l) => ({ nome: l.nome, email: l.email })));
    if (ok) setCsv("");
  }

  return (
    <section className="cartao painel-cadastro">
      <div className="cabecalho">
        <h2>Cadastrar alunos</h2>
        <button type="button" className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <p className="resumo">
        O nome completo (igual ao do sistema acadêmico) é usado na busca no SIORG; o e-mail ajuda a
        identificar o aluno no Moodle.
      </p>

      <div className="campos">
        <label>
          Turma
          <select value={escolhida} onChange={(e) => setTurmaSel(e.target.value)}>
            {lista.map((t) => (
              <option key={t.id} value={t.id}>
                {nomeDaTurma(t)} ({t.inscritos} inscritos)
              </option>
            ))}
          </select>
        </label>
        <p className="resumo">
          A turma ainda não existe? Crie primeiro em <Link to="/turmas/nova">Turmas</Link>.
        </p>
      </div>

      <div className="segmentos" role="tablist" aria-label="Forma de cadastro">
        <button
          type="button"
          role="tab"
          aria-selected={modo === "um"}
          className={modo === "um" ? "ativo" : undefined}
          onClick={() => setModo("um")}
        >
          Um aluno
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={modo === "lote"}
          className={modo === "lote" ? "ativo" : undefined}
          onClick={() => setModo("lote")}
        >
          Em lote (CSV)
        </button>
      </div>

      {modo === "um" ? (
        <form className="campos" onSubmit={enviarUm}>
          <label>
            Nome completo
            <input value={nome} onChange={(e) => setNome(e.target.value)} />
          </label>
          <label>
            E-mail (opcional)
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="submit" disabled={enviando}>
            {enviando ? "Salvando…" : "Cadastrar"}
          </button>
        </form>
      ) : (
        <form className="campos" onSubmit={enviarLote}>
          <p className="resumo">
            Arquivo CSV separado por <strong>;</strong> com as colunas <code>nome;email</code> (o
            cabeçalho é opcional e o e-mail pode ficar em branco).{" "}
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(MODELO_CSV)}`}
              download="modelo_alunos.csv"
            >
              Baixar modelo
            </a>
          </p>
          <input type="file" accept=".csv,.txt,text/csv" onChange={carregarArquivo} />
          <label>
            Ou cole o conteúdo aqui
            <textarea
              rows={5}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              placeholder={"nome;email\nMARIA DA SILVA;maria@exemplo.com"}
            />
          </label>

          {linhas.length > 0 && (
            <>
              <p className="resumo">
                {validas.length} aluno(s) prontos para cadastrar
                {comErro > 0 && (
                  <span className="erro">
                    {" "}
                    · {comErro} linha(s) com problema (não serão enviadas)
                  </span>
                )}
              </p>
              <div className="rolagem simples previa">
                <table className="lista-tabela">
                  <thead>
                    <tr>
                      <th className="num">Linha</th>
                      <th>Nome</th>
                      <th>E-mail</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l) => (
                      <tr key={l.linha} className={l.erro ? "linha-erro" : undefined}>
                        <td className="num">{l.linha}</td>
                        <td>{l.nome}</td>
                        <td>{l.email}</td>
                        <td>{l.erro ?? "OK"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <button type="submit" disabled={enviando || validas.length === 0}>
            {enviando ? "Enviando…" : `Cadastrar ${validas.length || ""} aluno(s)`}
          </button>
        </form>
      )}

      {erro && <p className="erro">{erro}</p>}
      {resultado && (
        <div>
          <p className="sucesso">{resultado.texto}</p>
          {resultado.divergentes.length > 0 && (
            <p className="resumo">
              E-mail diferente do já cadastrado (não alterado): {resultado.divergentes.join(", ")}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
