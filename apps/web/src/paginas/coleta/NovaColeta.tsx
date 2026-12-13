import { type FormEvent, useState } from "react";
import { MultiSelecao } from "../../componentes/MultiSelecao";
import { listar, useCarga } from "../../lib/dados";
import { supabase } from "../../lib/supabase";
import type { RoboStatus, TipoColeta } from "../../lib/tipos";
import { carregarTurmas } from "../Turma";
import { ListasCursos } from "./ListasCursos";

export const ROTULO_TIPO: Record<TipoColeta, string> = {
  moodle: "Moodle",
  academico: "Acadêmico (SIORG)",
  pipeline: "Moodle → Acadêmico",
  sheets: "Enviar ao Google Sheets",
};

const LIMITE_FILTRO = 8000;
type FiltroMoodle = "todos" | "turma" | "recuperacao" | "texto" | "cursos" | "alunos";
type OrigemAcad = "pendentes" | "turma" | "todos" | "cursos" | "alunos" | "nomes";
type Extrair = "completo" | "notas" | "participantes";
type Retomar = "perguntar" | "sim" | "nao";
type TabelaSheets = "moodle" | "participantes" | "academico";

const ROTULO_ABA: Record<TabelaSheets, string> = {
  moodle: "Notas do Moodle (Moodle_DB)",
  participantes: "Acessos do Moodle (Moodle_acessos_DB)",
  academico: "Acadêmico (Acadêmico_DB)",
};

const linhas = (t: string) =>
  t
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

export function NovaColeta({
  robo,
  aoCriar,
}: {
  robo: RoboStatus | null;
  aoCriar: (id: string) => void;
}) {
  const [tipo, setTipo] = useState<TipoColeta>("moodle");
  const [visivel, setVisivel] = useState(false);
  const [simular, setSimular] = useState(false);
  const [enviarSheets, setEnviarSheets] = useState(false);
  // Moodle
  const [extrair, setExtrair] = useState<Extrair>("completo");
  const [filtro, setFiltro] = useState<FiltroMoodle>("todos");
  const [turma, setTurma] = useState("");
  const [recuperacao, setRecuperacao] = useState(true);
  const [texto, setTexto] = useState("");
  const [cursosSel, setCursosSel] = useState<string[]>([]);
  const [alunosSel, setAlunosSel] = useState<string[]>([]);
  // Acadêmico
  const [origem, setOrigem] = useState<OrigemAcad>("pendentes");
  const [retomar, setRetomar] = useState<Retomar>("perguntar");
  // Sheets
  const [origemSheets, setOrigemSheets] = useState<"banco" | "csv">("banco");
  const [tabelas, setTabelas] = useState<TabelaSheets[]>(["moodle", "participantes", "academico"]);
  const [abaCsv, setAbaCsv] = useState<TabelaSheets>("moodle");
  const [csv, setCsv] = useState("");

  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const turmas = useCarga("turmas", carregarTurmas);
  const cursos = useCarga("cursos-moodle", async () => {
    const lista = await listar<{ id_curso: number; nome: string }>("cdados_moodle_cursos", {
      colunas: "id_curso,nome",
      ordem: ["nome", "id_curso"],
    });
    return [...new Set(lista.map((c) => c.nome))];
  });
  const nomes = useCarga("nomes-moodle", async () =>
    (
      await listar<{ nome: string }>("cdados_v_nomes_moodle", { colunas: "nome", ordem: ["nome"] })
    ).map((n) => n.nome),
  );
  const pendentes = useCarga("pendentes-acad", async () => {
    const { count } = await supabase
      .from("cdados_v_pendentes_academico")
      .select("*", { count: "exact", head: true });
    return count ?? 0;
  });

  const listaTurmas = turmas.dados ?? [];
  const turmaEscolhida = turma || listaTurmas[0]?.id || "";
  const usaMoodle = tipo === "moodle" || tipo === "pipeline";
  const usaAcademico = tipo === "academico";
  const arquivos = robo?.info.arquivos?.[abaCsv] ?? [];
  const csvEscolhido = csv && arquivos.includes(csv) ? csv : (arquivos[0] ?? "");

  function alternarTabela(t: TabelaSheets) {
    setTabelas((atual) => (atual.includes(t) ? atual.filter((x) => x !== t) : [...atual, t]));
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const params: Record<string, unknown> = { modo: visivel ? "visivel" : "oculto" };
    if (simular) params.simular = true;
    if (tipo !== "sheets") params.enviar_sheets = enviarSheets;

    if (usaMoodle) {
      params.extrair = extrair;
      if (filtro === "todos") Object.assign(params, { filtro_modo: "1", filtro: "" });
      else if (filtro === "turma") {
        if (recuperacao)
          Object.assign(params, { filtro_modo: "2", filtro: `(${turmaEscolhida})|recuperação` });
        else Object.assign(params, { filtro_modo: "1", filtro: `(${turmaEscolhida})` });
      } else if (filtro === "recuperacao")
        // Cursos "<disciplina> - Recuperação" (recuperação final, todas as turmas).
        Object.assign(params, { filtro_modo: "2", filtro: "recuperação" });
      else if (filtro === "texto")
        Object.assign(params, { filtro_modo: "1", filtro: texto.trim() });
      else if (filtro === "cursos")
        Object.assign(params, { filtro_modo: "2", filtro: cursosSel.join("|") });
      else Object.assign(params, { filtro_modo: "3", filtro: alunosSel.join("|") });
      if (filtro !== "todos" && !String(params.filtro).trim())
        return setErro("Informe ou selecione o filtro.");
      if (String(params.filtro).length > LIMITE_FILTRO) {
        return setErro(
          "O filtro ficou grande demais. Selecione menos itens ou use outro modo de filtro.",
        );
      }
    }
    if (usaAcademico) {
      params.origem = origem;
      params.retomar = retomar;
      if (origem === "turma") params.turma = turmaEscolhida;
      if (origem === "cursos") {
        if (cursosSel.length === 0) return setErro("Selecione ao menos um curso.");
        params.cursos = cursosSel;
      }
      if (origem === "alunos") {
        if (alunosSel.length === 0) return setErro("Selecione ao menos um aluno.");
        params.alunos = alunosSel;
      }
      if (origem === "nomes") {
        const lista = linhas(texto);
        if (lista.length === 0) return setErro("Informe ao menos um nome.");
        params.nomes = lista;
      }
    }
    if (tipo === "sheets") {
      params.origem = origemSheets;
      if (origemSheets === "banco") {
        if (tabelas.length === 0) return setErro("Marque ao menos uma tabela para enviar.");
        params.tabelas = tabelas;
      } else {
        if (!csvEscolhido)
          return setErro("Nenhum CSV disponível. O robô lista os arquivos que ele gerou.");
        Object.assign(params, { aba: abaCsv, csv: csvEscolhido });
      }
    }

    setEnviando(true);
    const { data, error } = await supabase
      .from("cdados_jobs")
      .insert({ tipo, params })
      .select("id")
      .single();
    setEnviando(false);
    if (error) return setErro(error.message);
    aoCriar(data.id as string);
  }

  const seletorTurma = (
    <label>
      Turma
      <select value={turmaEscolhida} onChange={(e) => setTurma(e.target.value)}>
        {listaTurmas.map((t) => (
          <option key={t.id} value={t.id}>
            {t.id} ({t.inscritos} inscritos)
          </option>
        ))}
      </select>
    </label>
  );

  // Mesmo seletor de cursos para o Moodle e para o acadêmico, com as listas salvas acima.
  const seletorCursos = (
    <>
      <ListasCursos
        cursos={cursos.dados ?? []}
        carregandoCursos={cursos.carregando}
        selecionados={cursosSel}
        aoMudar={setCursosSel}
      />
      <MultiSelecao
        rotulo="Cursos do Moodle"
        itens={cursos.dados ?? []}
        carregando={cursos.carregando}
        selecionados={cursosSel}
        aoMudar={setCursosSel}
      />
    </>
  );

  return (
    <form className="cartao nova-coleta" onSubmit={enviar}>
      <h2>Nova coleta</h2>
      <label>
        O que fazer
        <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoColeta)}>
          {(Object.keys(ROTULO_TIPO) as TipoColeta[]).map((t) => (
            <option key={t} value={t}>
              {ROTULO_TIPO[t]}
            </option>
          ))}
        </select>
      </label>

      {usaMoodle && (
        <>
          <label>
            O que extrair do Moodle
            <select value={extrair} onChange={(e) => setExtrair(e.target.value as Extrair)}>
              <option value="completo">Completo (notas e participantes)</option>
              <option value="notas">Só notas</option>
              {tipo === "moodle" && <option value="participantes">Só participantes</option>}
            </select>
          </label>
          <label>
            Quais cursos
            <select value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroMoodle)}>
              <option value="todos">Todos os cursos</option>
              <option value="turma">De uma turma</option>
              <option value="recuperacao">Disciplinas de recuperação final</option>
              <option value="texto">Texto livre (ex.: 2026, &gt;=2025, Big Data)</option>
              <option value="cursos">Por curso (lista)</option>
              <option value="alunos">Por aluno (lista)</option>
            </select>
          </label>
          {filtro === "turma" && (
            <>
              {seletorTurma}
              <label className="opcao">
                <input
                  type="checkbox"
                  checked={recuperacao}
                  onChange={(e) => setRecuperacao(e.target.checked)}
                />
                Incluir cursos de recuperação
              </label>
            </>
          )}
          {filtro === "texto" && (
            <label>
              Filtro
              <input value={texto} onChange={(e) => setTexto(e.target.value)} />
            </label>
          )}
          {filtro === "cursos" && seletorCursos}
          {filtro === "alunos" && (
            <MultiSelecao
              rotulo="Alunos"
              itens={nomes.dados ?? []}
              carregando={nomes.carregando}
              selecionados={alunosSel}
              aoMudar={setAlunosSel}
            />
          )}
        </>
      )}

      {usaAcademico && (
        <>
          <label>
            Quais alunos buscar no SIORG
            <select value={origem} onChange={(e) => setOrigem(e.target.value as OrigemAcad)}>
              <option value="pendentes">
                Pendentes (faltantes ou desatualizados)
                {pendentes.dados !== null ? ` — ${pendentes.dados}` : ""}
              </option>
              <option value="turma">Alunos de uma turma</option>
              <option value="todos">Todos os alunos do Moodle</option>
              <option value="cursos">Por curso (lista)</option>
              <option value="alunos">Por aluno (lista)</option>
              <option value="nomes">Nomes digitados</option>
            </select>
          </label>
          {origem === "turma" && seletorTurma}
          {origem === "cursos" && seletorCursos}
          {origem === "alunos" && (
            <MultiSelecao
              rotulo="Alunos"
              itens={nomes.dados ?? []}
              carregando={nomes.carregando}
              selecionados={alunosSel}
              aoMudar={setAlunosSel}
            />
          )}
          {origem === "nomes" && (
            <label>
              Um nome por linha
              <textarea rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} />
            </label>
          )}
          <label>
            Se houver uma extração incompleta desta lista
            <select value={retomar} onChange={(e) => setRetomar(e.target.value as Retomar)}>
              <option value="perguntar">Perguntar o que fazer</option>
              <option value="sim">Continuar de onde parou</option>
              <option value="nao">Recomeçar do zero</option>
            </select>
          </label>
        </>
      )}

      {tipo === "sheets" && (
        <>
          <label>
            De onde enviar
            <select
              value={origemSheets}
              onChange={(e) => setOrigemSheets(e.target.value as "banco" | "csv")}
            >
              <option value="banco">
                Dados atuais do banco (como o antigo "Supabase → Sheets")
              </option>
              <option value="csv">Um CSV gerado pelos robôs (como o antigo "Enviar CSV")</option>
            </select>
          </label>
          {origemSheets === "banco" ? (
            <fieldset className="multi">
              <legend>Tabelas</legend>
              {(Object.keys(ROTULO_ABA) as TabelaSheets[]).map((t) => (
                <label key={t} className="opcao">
                  <input
                    type="checkbox"
                    checked={tabelas.includes(t)}
                    onChange={() => alternarTabela(t)}
                  />
                  {ROTULO_ABA[t]}
                </label>
              ))}
            </fieldset>
          ) : (
            <>
              <label>
                Aba de destino
                <select value={abaCsv} onChange={(e) => setAbaCsv(e.target.value as TabelaSheets)}>
                  {(Object.keys(ROTULO_ABA) as TabelaSheets[]).map((t) => (
                    <option key={t} value={t}>
                      {ROTULO_ABA[t]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Arquivo
                <select value={csvEscolhido} onChange={(e) => setCsv(e.target.value)}>
                  {arquivos.length === 0 && (
                    <option value="">Nenhum arquivo (o robô precisa estar ligado)</option>
                  )}
                  {arquivos.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </>
      )}

      {tipo !== "sheets" && (
        <label className="opcao">
          <input
            type="checkbox"
            checked={enviarSheets}
            onChange={(e) => setEnviarSheets(e.target.checked)}
          />
          Enviar ao Google Sheets ao terminar
        </label>
      )}
      {tipo !== "sheets" && (
        <label className="opcao">
          <input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />
          Mostrar o navegador no computador do robô (mais lento)
        </label>
      )}
      <label className="opcao">
        <input type="checkbox" checked={simular} onChange={(e) => setSimular(e.target.checked)} />
        Modo de teste (não acessa Moodle nem SIORG e não envia nada)
      </label>
      {erro && <p className="erro">{erro}</p>}
      <button type="submit" disabled={enviando}>
        {enviando ? "Enviando…" : "Iniciar"}
      </button>
    </form>
  );
}
