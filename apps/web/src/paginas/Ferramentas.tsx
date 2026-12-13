import { normalizeName } from "@cdados/core";
import { type FormEvent, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { listar, useCarga } from "../lib/dados";
import { fmtDataHora } from "../lib/formato";
import { supabase } from "../lib/supabase";
import type { Apelido, NomeSemVinculo, Pendente } from "../lib/tipos";
import { CursosMoodle, EscalasNotas } from "./ferramentas/CursosMoodle";

type Aba = "nomes" | "comparar" | "cursos" | "escalas";

const ABAS: { id: Aba; rotulo: string }[] = [
  { id: "nomes", rotulo: "Ajuste de nomes (Moodle → SIORG)" },
  { id: "comparar", rotulo: "Comparar Moodle × Acadêmico" },
  { id: "cursos", rotulo: "Cursos do Moodle" },
  { id: "escalas", rotulo: "Escalas das notas" },
];

export function Ferramentas() {
  const [aba, setAba] = useState<Aba>("nomes");
  return (
    <>
      <h1>Ferramentas</h1>
      <div className="segmentos" role="tablist" aria-label="Ferramentas">
        {ABAS.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={aba === a.id}
            className={aba === a.id ? "ativo" : undefined}
            onClick={() => setAba(a.id)}
          >
            {a.rotulo}
          </button>
        ))}
      </div>
      {aba === "nomes" && <AjusteNomes />}
      {aba === "comparar" && <CompararBases />}
      {aba === "cursos" && <CursosMoodle />}
      {aba === "escalas" && <EscalasNotas />}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Ajuste de nomes
// ---------------------------------------------------------------------------------------------
function AjusteNomes() {
  const [versao, setVersao] = useState(0);
  const [moodle, setMoodle] = useState("");
  const [siorg, setSiorg] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [trabalhando, setTrabalhando] = useState(false);

  const apelidos = useCarga(`apelidos:${versao}`, async () => {
    const { data, error } = await supabase
      .from("cdados_aluno_alias")
      .select("alias_chave,alias,aluno:cdados_alunos(nome)")
      .order("alias")
      .limit(5000);
    if (error) throw new Error(error.message);
    return data as unknown as Apelido[];
  });
  const nomesMoodle = useCarga(`nomes-moodle:${versao}`, async () =>
    (
      await listar<{ nome: string }>("cdados_v_nomes_moodle", { colunas: "nome", ordem: ["nome"] })
    ).map((n) => n.nome),
  );
  const nomesAlunos = useCarga("nomes-alunos", async () =>
    (
      await listar<{ nome: string; id: string }>("cdados_alunos", {
        colunas: "id,nome",
        ordem: ["nome", "id"],
      })
    ).map((n) => n.nome),
  );
  const semVinculo = useCarga(`sem-vinculo:${versao}`, () =>
    listar<NomeSemVinculo>("cdados_v_nomes_sem_vinculo", { ordem: ["nome"] }),
  );

  const conhecidos = useMemo(() => new Set(nomesMoodle.dados ?? []), [nomesMoodle.dados]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const m = moodle.trim();
    const s = siorg.trim();
    if (!m || !s) return setMsg({ tipo: "erro", texto: "Preencha ambos os campos." });
    if (conhecidos.size > 0 && !conhecidos.has(m)) {
      const seguir = window.confirm(
        `O nome '${m}' não foi encontrado na base de dados do Moodle.\nIsso pode ser um erro de digitação.\n\nDeseja salvar o mapeamento mesmo assim?`,
      );
      if (!seguir) return;
    }
    setTrabalhando(true);
    const { error } = await supabase.rpc("cdados_vincular_nome", { p_alias: m, p_nome: s });
    setTrabalhando(false);
    if (error) return setMsg({ tipo: "erro", texto: error.message });
    setMsg({
      tipo: "ok",
      texto:
        normalizeName(m) === normalizeName(s)
          ? "Os nomes são equivalentes (sem acento, caixa e prefixo): o aluno foi ligado direto pelo nome, sem criar apelido."
          : "Ajuste salvo. As notas e participantes desse nome já foram ligados ao aluno.",
    });
    setMoodle("");
    setSiorg("");
    setVersao((v) => v + 1);
  }

  async function remover(a: Apelido) {
    if (
      !window.confirm(`Remover o ajuste '${a.alias}'? O nome volta a ficar sem aluno nas coletas.`)
    )
      return;
    setMsg(null);
    const { error } = await supabase.rpc("cdados_remover_apelido", {
      p_alias_chave: a.alias_chave,
    });
    if (error) return setMsg({ tipo: "erro", texto: error.message });
    setMsg({ tipo: "ok", texto: "Ajuste removido." });
    setVersao((v) => v + 1);
  }

  return (
    <>
      <p className="resumo">
        Quando o nome de um aluno no Moodle é diferente do nome no sistema acadêmico (SIORG),
        cadastre aqui. O robô do acadêmico usa o nome do SIORG na busca, e as notas do Moodle passam
        a ser ligadas ao aluno certo.
      </p>
      <form className="cartao form-nomes" onSubmit={salvar}>
        <label>
          Nome no Moodle
          <input
            list="lista-nomes-moodle"
            value={moodle}
            onChange={(e) => setMoodle(e.target.value)}
            placeholder={
              nomesMoodle.carregando ? "Carregando nomes…" : "Comece a digitar para ver sugestões"
            }
          />
        </label>
        <datalist id="lista-nomes-moodle">
          {(nomesMoodle.dados ?? []).map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <label>
          Nome correto (SIORG)
          <input
            list="lista-nomes-alunos"
            value={siorg}
            onChange={(e) => setSiorg(e.target.value)}
          />
        </label>
        <datalist id="lista-nomes-alunos">
          {(nomesAlunos.dados ?? []).map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <button type="submit" disabled={trabalhando}>
          {trabalhando ? "Salvando…" : "Adicionar / Atualizar"}
        </button>
        {msg && <p className={msg.tipo === "erro" ? "erro" : "sucesso"}>{msg.texto}</p>}
      </form>

      <h2>Ajustes cadastrados ({apelidos.dados?.length ?? 0})</h2>
      {apelidos.erro && <p className="erro">{apelidos.erro}</p>}
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome no Moodle</th>
              <th>Nome no SIORG</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(apelidos.dados ?? []).length === 0 && (
              <tr>
                <td colSpan={3}>
                  {apelidos.carregando ? "Carregando…" : "Nenhum ajuste cadastrado."}
                </td>
              </tr>
            )}
            {(apelidos.dados ?? []).map((a) => (
              <tr key={a.alias_chave}>
                <td>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setMoodle(a.alias);
                      setSiorg(a.aluno?.nome ?? "");
                    }}
                  >
                    {a.alias}
                  </button>
                </td>
                <td>{a.aluno?.nome}</td>
                <td className="num">
                  <button type="button" className="secundario" onClick={() => remover(a)}>
                    Remover
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Nomes do Moodle ainda sem aluno ({semVinculo.dados?.length ?? 0})</h2>
      <p className="resumo">
        São estudantes coletados cujo nome não bate com nenhum aluno cadastrado. Clique no nome para
        preencher o formulário.
      </p>
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome no Moodle</th>
              <th>E-mail</th>
              <th className="num">Cursos</th>
              <th>Visto em</th>
            </tr>
          </thead>
          <tbody>
            {(semVinculo.dados ?? []).length === 0 && (
              <tr>
                <td colSpan={4}>
                  {semVinculo.carregando
                    ? "Carregando…"
                    : "Todos os nomes estão ligados a um aluno."}
                </td>
              </tr>
            )}
            {(semVinculo.dados ?? []).map((n) => (
              <tr key={n.nome}>
                <td>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setMoodle(n.nome);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    {n.nome}
                  </button>
                </td>
                <td>{n.email}</td>
                <td className="num">{n.cursos}</td>
                <td>{fmtDataHora(n.visto_em)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Comparar Moodle × Acadêmico
// ---------------------------------------------------------------------------------------------
const ROTULO_MOTIVO: Record<Pendente["motivo"], string> = {
  sem_registro: "Sem registro no acadêmico",
  desatualizado: "Acadêmico desatualizado (Moodle mais recente)",
  sem_vinculo: "Nome do Moodle sem aluno cadastrado",
};

function CompararBases() {
  const navigate = useNavigate();
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  const pendentes = useCarga("pendentes-lista", () =>
    listar<Pendente>("cdados_v_pendentes_academico", { ordem: ["motivo", "nome"] }),
  );
  const lista = pendentes.dados ?? [];
  const contagem = (m: Pendente["motivo"]) => lista.filter((p) => p.motivo === m).length;
  const visiveis = lista.filter((p) => !motivo || p.motivo === motivo);

  function baixarCsv() {
    // Mesmo formato do antigo faltantes_moodle_academico.csv
    const linhas = [
      ["Curso", "ID", "Nome", "Email"],
      ["", "", "", ""],
      ...visiveis.map((p, i) => [
        "Curso Faltante",
        "",
        p.nome,
        p.email ?? `email_${i}@faltante.com`,
      ]),
    ];
    const texto = `﻿${linhas.map((l) => l.join(";")).join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "faltantes_moodle_academico.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function reprocessar() {
    setErro(null);
    setCriando(true);
    const { error } = await supabase.from("cdados_jobs").insert({
      tipo: "academico",
      params: { modo: "oculto", origem: "pendentes", retomar: "perguntar" },
    });
    setCriando(false);
    if (error) return setErro(error.message);
    navigate("/coleta");
  }

  return (
    <>
      <p className="resumo">
        Mostra quem está no Moodle e ainda não tem dados no sistema acadêmico, ou cujo acadêmico
        está mais antigo que a última coleta do Moodle. É a lista usada em "Pendentes" na central de
        coleta.
      </p>
      <section className="grade pequena">
        {(Object.keys(ROTULO_MOTIVO) as Pendente["motivo"][]).map((m) => (
          <div className="cartao" key={m}>
            <span className="rotulo">{ROTULO_MOTIVO[m]}</span>
            <strong className="valor">{pendentes.carregando ? "…" : contagem(m)}</strong>
          </div>
        ))}
      </section>
      <div className="barra">
        <select
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          aria-label="Filtrar por motivo"
        >
          <option value="">Todos os motivos</option>
          {(Object.keys(ROTULO_MOTIVO) as Pendente["motivo"][]).map((m) => (
            <option key={m} value={m}>
              {ROTULO_MOTIVO[m]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secundario"
          onClick={baixarCsv}
          disabled={visiveis.length === 0}
        >
          Baixar CSV
        </button>
        <button type="button" onClick={reprocessar} disabled={criando || lista.length === 0}>
          {criando ? "Criando…" : "Reprocessar pendentes no acadêmico"}
        </button>
        <span className="resumo">{visiveis.length} aluno(s)</span>
      </div>
      {(erro || pendentes.erro) && <p className="erro">{erro ?? pendentes.erro}</p>}
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome (Moodle)</th>
              <th>Motivo</th>
              <th>Moodle em</th>
              <th>Acadêmico em</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={4}>
                  {pendentes.carregando
                    ? "Carregando…"
                    : "Todos os alunos do Moodle estão atualizados no acadêmico."}
                </td>
              </tr>
            )}
            {visiveis.slice(0, 500).map((p) => (
              <tr key={`${p.motivo}-${p.nome}`}>
                <td>{p.nome}</td>
                <td>{ROTULO_MOTIVO[p.motivo]}</td>
                <td>{fmtDataHora(p.moodle_em)}</td>
                <td>{fmtDataHora(p.acad_em) || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visiveis.length > 500 && (
        <p className="resumo">Mostrando os primeiros 500. Baixe o CSV para ver todos.</p>
      )}
    </>
  );
}
