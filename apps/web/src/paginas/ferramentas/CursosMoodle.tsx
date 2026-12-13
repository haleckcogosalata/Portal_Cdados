import { useMemo, useState } from "react";
import { listar, useCarga } from "../../lib/dados";
import { fmtNota } from "../../lib/formato";
import { supabase } from "../../lib/supabase";
import { carregarDisciplinas } from "../Disciplinas";

/** Linha de cdados_v_cursos_moodle. */
interface CursoMoodle {
  id_curso: number;
  nome: string;
  base: string;
  turma_id: string | null;
  recuperacao: boolean;
  disciplina_codigo: string | null;
  ignorado: boolean;
  escala_auto: number | null;
  escala_manual: number | null;
  escala: number | null;
  escala_obs: string | null;
  notas: number;
  numericas: number;
  maior: number | null;
  acima_escala: number;
}

const IGNORAR = "__ignorar__";

const chave = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const carregarCursos = () =>
  listar<CursoMoodle>("cdados_v_cursos_moodle", { ordem: ["nome", "id_curso"] });

type Mensagem = { tipo: "ok" | "erro"; texto: string } | null;

// ---------------------------------------------------------------------------------------------
// Cursos do Moodle -> disciplina (ou ignorado)
// ---------------------------------------------------------------------------------------------
export function CursosMoodle() {
  const [versao, setVersao] = useState(0);
  const [filtro, setFiltro] = useState<"pendentes" | "ignorados" | "todos">("pendentes");
  const [msg, setMsg] = useState<Mensagem>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const cursos = useCarga("cursos-moodle-classificacao", carregarCursos, versao);
  const disciplinas = useCarga("disciplinas", carregarDisciplinas);

  // Um grupo por nome de curso sem a turma: classificar o nome vale para todas as turmas.
  const grupos = useMemo(() => {
    const mapa = new Map<string, { base: string; cursos: CursoMoodle[] }>();
    for (const c of cursos.dados ?? []) {
      const k = chave(c.base);
      const g = mapa.get(k) ?? { base: c.base, cursos: [] };
      g.cursos.push(c);
      mapa.set(k, g);
    }
    return [...mapa.values()]
      .map((g) => {
        const comDisc = g.cursos.find((c) => c.disciplina_codigo)?.disciplina_codigo ?? null;
        const ignorado = g.cursos.some((c) => c.ignorado);
        return { ...g, codigo: comDisc, ignorado };
      })
      .sort((a, b) => a.base.localeCompare(b.base, "pt-BR"));
  }, [cursos.dados]);

  const visiveis = grupos.filter((g) =>
    filtro === "pendentes" ? !g.codigo && !g.ignorado : filtro === "ignorados" ? g.ignorado : true,
  );
  const pendentes = grupos.filter((g) => !g.codigo && !g.ignorado).length;

  async function classificar(base: string, valor: string) {
    if (!valor) return;
    setMsg(null);
    setSalvando(base);
    const { data, error } = await supabase.rpc("cdados_classificar_curso", {
      p_base: base,
      p_codigo: valor === IGNORAR ? null : valor,
    });
    setSalvando(null);
    if (error) return setMsg({ tipo: "erro", texto: error.message });
    setMsg({
      tipo: "ok",
      texto:
        valor === IGNORAR
          ? `"${base}" marcado como ignorado (${data} curso(s)).`
          : `"${base}" ligado a ${valor} (${data} curso(s)). As próximas coletas já usam essa ligação.`,
    });
    setVersao((v) => v + 1);
  }

  if (cursos.erro) return <ErroMigracao erro={cursos.erro} />;

  return (
    <>
      <p className="resumo">
        O Moodle não tem código de disciplina: o curso é reconhecido pelo nome (sem a turma). Ligue
        cada nome à disciplina certa, ou marque como ignorado o que não é disciplina (Coordenação,
        Tutoria…). Os cursos ignorados continuam valendo para o último acesso e as inscrições.
      </p>
      <div className="barra">
        <div className="segmentos" role="tablist" aria-label="Filtro">
          {(
            [
              ["pendentes", `Sem disciplina (${pendentes})`],
              ["ignorados", "Ignorados"],
              ["todos", "Todos"],
            ] as const
          ).map(([v, rotulo]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={filtro === v}
              className={filtro === v ? "ativo" : undefined}
              onClick={() => setFiltro(v)}
            >
              {rotulo}
            </button>
          ))}
        </div>
        <span className="resumo">
          {cursos.carregando ? "Carregando…" : `${visiveis.length} nome(s)`}
        </span>
      </div>
      {msg && <p className={msg.tipo === "ok" ? "sucesso" : "erro"}>{msg.texto}</p>}
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Nome do curso no Moodle</th>
              <th>Turmas</th>
              <th className="num">Notas</th>
              <th>Disciplina</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={4} className="resumo">
                  {filtro === "pendentes" ? "Todos os cursos estão classificados." : "Nada aqui."}
                </td>
              </tr>
            )}
            {visiveis.map((g) => (
              <tr key={g.base}>
                <td>{g.base}</td>
                <td>
                  {[
                    ...new Set(
                      g.cursos.map((c) => (c.recuperacao ? "Recuperação" : (c.turma_id ?? "?"))),
                    ),
                  ]
                    .sort()
                    .map((t) => (
                      <span key={t} className="selo">
                        {t}
                      </span>
                    ))}
                </td>
                <td className="num">{g.cursos.reduce((s, c) => s + c.notas, 0) || ""}</td>
                <td>
                  <select
                    value={g.ignorado ? IGNORAR : (g.codigo ?? "")}
                    disabled={salvando === g.base || disciplinas.carregando}
                    onChange={(e) => classificar(g.base, e.target.value)}
                    aria-label={`Disciplina de ${g.base}`}
                  >
                    <option value="" disabled>
                      — escolha a disciplina —
                    </option>
                    {(disciplinas.dados ?? []).map((d) => (
                      <option key={d.codigo} value={d.codigo}>
                        {d.codigo} · {d.nome}
                      </option>
                    ))}
                    <option value={IGNORAR}>Ignorar (não é disciplina)</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Escala das notas por curso
// ---------------------------------------------------------------------------------------------
export function EscalasNotas() {
  const [versao, setVersao] = useState(0);
  const [todos, setTodos] = useState(false);
  const [edicao, setEdicao] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<Mensagem>(null);
  const cursos = useCarga("cursos-moodle-escalas", carregarCursos, versao);

  const comNotas = (cursos.dados ?? []).filter((c) => c.disciplina_codigo && c.numericas > 0);
  // Merece conferência: nota acima da escala, escala fora de 0-10/0-100, correção manual, ou a maior
  // nota bem abaixo da escala (0-100 com maior nota 99,6 é normal; com 85 já é suspeito).
  const revisar = (c: CursoMoodle) =>
    c.acima_escala > 0 ||
    c.escala_manual !== null ||
    (c.escala_auto !== null && c.escala_auto !== 10 && c.escala_auto !== 100) ||
    (c.maior !== null && c.escala !== null && c.maior < 0.9 * c.escala);
  const visiveis = (todos ? comNotas : comNotas.filter(revisar)).sort(
    (a, b) => Number(revisar(b)) - Number(revisar(a)) || a.nome.localeCompare(b.nome, "pt-BR"),
  );

  async function salvar(c: CursoMoodle, valor: number | null) {
    setMsg(null);
    if (valor !== null && (!Number.isFinite(valor) || valor <= 0)) {
      return setMsg({ tipo: "erro", texto: "A escala deve ser um número maior que zero." });
    }
    const { error } = await supabase.rpc("cdados_definir_escala", {
      p_curso: c.id_curso,
      p_escala: valor,
    });
    if (error) return setMsg({ tipo: "erro", texto: error.message });
    setMsg({
      tipo: "ok",
      texto:
        valor === null
          ? `${c.nome}: voltou para a escala automática.`
          : `${c.nome}: escala 0–${valor}; as notas 0–10 foram recalculadas.`,
    });
    setEdicao(({ [c.id_curso]: _, ...resto }) => resto);
    setVersao((v) => v + 1);
  }

  if (cursos.erro) return <ErroMigracao erro={cursos.erro} />;

  return (
    <>
      <p className="resumo">
        Cada professor usa uma escala (0–10, 0–100, 0–60, 0–300…). A escala é detectada pelas notas
        do curso, sem deixar que poucas notas fora da curva a definam; as notas viram 0–10 com duas
        casas. Aqui ficam os cursos que merecem conferência; corrija a escala quando a detecção
        errar.
      </p>
      <div className="barra">
        <label className="opcao">
          <input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />
          Mostrar todos os cursos
        </label>
        <span className="resumo">
          {cursos.carregando
            ? "Carregando…"
            : `${visiveis.length} curso(s) · ${comNotas.filter(revisar).length} para conferir`}
        </span>
      </div>
      {msg && <p className={msg.tipo === "ok" ? "sucesso" : "erro"}>{msg.texto}</p>}
      <div className="rolagem simples">
        <table className="lista-tabela">
          <thead>
            <tr>
              <th>Curso</th>
              <th className="num">Maior nota</th>
              <th className="num">Escala detectada</th>
              <th>Observação</th>
              <th className="num">Acima de 10</th>
              <th>Escala usada</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={6} className="resumo">
                  Nenhum curso precisa de conferência.
                </td>
              </tr>
            )}
            {visiveis.map((c) => (
              <tr key={c.id_curso}>
                <td>
                  {c.nome}
                  {c.disciplina_codigo && <span className="selo">{c.disciplina_codigo}</span>}
                </td>
                <td className="num">{c.maior ?? ""}</td>
                <td className="num">{c.escala_auto ?? ""}</td>
                <td className="resumo">{c.escala_obs}</td>
                <td className="num">{c.acima_escala || ""}</td>
                <td>
                  <form
                    className="escala-manual"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const t = (edicao[c.id_curso] ?? "").replace(",", ".").trim();
                      salvar(c, t === "" ? null : Number(t));
                    }}
                  >
                    <input
                      inputMode="decimal"
                      aria-label={`Escala de ${c.nome}`}
                      placeholder={fmtNota(c.escala) || ""}
                      value={edicao[c.id_curso] ?? c.escala_manual?.toString() ?? ""}
                      onChange={(e) => setEdicao((v) => ({ ...v, [c.id_curso]: e.target.value }))}
                    />
                    <button type="submit" className="secundario">
                      Salvar
                    </button>
                    {c.escala_manual !== null && (
                      <button type="button" className="link" onClick={() => salvar(c, null)}>
                        automática
                      </button>
                    )}
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ErroMigracao({ erro }: { erro: string }) {
  return (
    <p className="erro">
      {erro}
      {/cdados_v_cursos_moodle/.test(erro) &&
        " — aplique a migração 20261026110000_cdados_tratamento_dados.sql no Supabase."}
    </p>
  );
}
