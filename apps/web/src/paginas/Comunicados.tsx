import {
  type Comunicado,
  dataBr,
  diaDaSemana,
  diasEntre,
  type EventoLista,
  infoComunicado,
  montarComunicados,
  type Publico,
  somarDias,
  TIPOS_COMUNICADO,
  type TipoComunicado,
  textoComunicado,
  textoFaltam,
} from "@cdados/core";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { carregarEquipe, carregarRecuperacoesFinais } from "../lib/cadastros";
import { listar, useCarga } from "../lib/dados";
import { hojeIso } from "../lib/formato";
import type { Docente } from "../lib/tipos";

const PERIODOS = [7, 14, 21, 30] as const;
const CHAVE_ENVIADOS = "cdados:comunicados:enviados";
const PUBLICOS: { id: Publico; rotulo: string; descricao: string }[] = [
  {
    id: "docentes",
    rotulo: "Para docentes",
    descricao: "Avisos para os grupos de WhatsApp das disciplinas.",
  },
  {
    id: "alunos",
    rotulo: "Para alunos",
    descricao: "Avisos para as turmas (por exemplo, o prazo da recuperação final).",
  },
];

function lerEnviados(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(CHAVE_ENVIADOS) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function Comunicados() {
  const hoje = hojeIso();
  const [publico, setPublico] = useState<Publico>("docentes");
  const [inicio, setInicio] = useState(hoje);
  const [dias, setDias] = useState<number>(7);
  const [tipos, setTipos] = useState<Set<TipoComunicado>>(
    () => new Set(TIPOS_COMUNICADO.map((t) => t.tipo)),
  );
  const [ocultarEnviados, setOcultarEnviados] = useState(false);
  const [enviados, setEnviados] = useState<Set<string>>(lerEnviados);
  // Textos ajustados à mão antes de copiar (valem até recarregar a página).
  const [editados, setEditados] = useState<Record<string, string>>({});

  const fim = somarDias(inicio, dias - 1);
  // Um dia antes do início: o aviso "notas da recuperação final" sai no dia seguinte ao prazo.
  const eventos = useCarga(`comunicados:${inicio}:${fim}`, () =>
    listar<EventoLista>("cdados_v_lista_eventos", {
      ordem: ["data_inicio", "origem", "disciplina", "dado"],
      filtro: (q) => q.gte("data_inicio", somarDias(inicio, -1)).lte("data_inicio", fim),
    }),
  );
  const equipe = useCarga("equipe", carregarEquipe);
  const rfn = useCarga("rfn", carregarRecuperacoesFinais);

  useEffect(() => {
    localStorage.setItem(CHAVE_ENVIADOS, JSON.stringify([...enviados]));
  }, [enviados]);

  const nomeTurma = useMemo(() => {
    const nomes = new Map((equipe.dados?.turmas ?? []).map((t) => [t.id, t.nome?.trim() || t.id]));
    return (id: string) => nomes.get(id) ?? id;
  }, [equipe.dados]);

  // Avisos cujo dia de envio está no período escolhido.
  const doPeriodo = useMemo(
    () =>
      montarComunicados(eventos.dados ?? []).filter(
        (c) => c.data_inicio >= inicio && c.data_inicio <= fim,
      ),
    [eventos.dados, inicio, fim],
  );
  const doPublico = doPeriodo.filter((c) => c.publico === publico);
  const lista = doPublico.filter(
    (c) => tipos.has(c.tipo) && (!ocultarEnviados || !enviados.has(c.id)),
  );
  const porDia = useMemo(() => {
    const mapa = new Map<string, Comunicado[]>();
    for (const c of lista) mapa.set(c.data_inicio, [...(mapa.get(c.data_inicio) ?? []), c]);
    return [...mapa];
  }, [lista]);

  // Próxima recuperação final ainda aberta, para sugerir ampliar o período no aviso aos alunos.
  const proximaRfn = (rfn.dados ?? []).map((r) => r.data).find((d) => d >= hoje);

  function alternarTipo(t: TipoComunicado) {
    setTipos((atual) => {
      const novo = new Set(atual);
      if (novo.has(t)) novo.delete(t);
      else novo.add(t);
      return novo;
    });
  }

  function alternarEnviado(id: string) {
    setEnviados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  const contagem = (t: TipoComunicado) => doPublico.filter((c) => c.tipo === t).length;
  const qtdEnviados = doPublico.filter((c) => enviados.has(c.id)).length;
  const periodos: number[] = PERIODOS.includes(dias as (typeof PERIODOS)[number])
    ? [...PERIODOS]
    : [...PERIODOS, dias].sort((a, b) => a - b);

  return (
    <>
      <div className="cabecalho">
        <h1>Comunicados</h1>
        <div className="segmentos" role="tablist" aria-label="Público">
          {PUBLICOS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={publico === p.id}
              className={publico === p.id ? "ativo" : undefined}
              onClick={() => setPublico(p.id)}
            >
              {p.rotulo} ({doPeriodo.filter((c) => c.publico === p.id).length})
            </button>
          ))}
        </div>
        <span className="resumo">{PUBLICOS.find((p) => p.id === publico)?.descricao}</span>
      </div>

      <div className="barra">
        <label className="opcao">
          A partir de
          <input
            type="date"
            value={inicio}
            onChange={(e) => e.target.value && setInicio(e.target.value)}
          />
        </label>
        <label className="opcao">
          Próximos
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
            {periodos.map((p) => (
              <option key={p} value={p}>
                {p} dias{p === 7 ? " (padrão)" : ""}
              </option>
            ))}
          </select>
        </label>
        {(inicio !== hoje || dias !== 7) && (
          <button
            type="button"
            className="secundario"
            onClick={() => {
              setInicio(hoje);
              setDias(7);
            }}
          >
            Voltar para os próximos 7 dias
          </button>
        )}
        <label className="opcao">
          <input
            type="checkbox"
            checked={ocultarEnviados}
            onChange={(e) => setOcultarEnviados(e.target.checked)}
          />
          Ocultar enviados
        </label>
      </div>

      <div className="com-filtros">
        {TIPOS_COMUNICADO.filter((t) => t.publico === publico).map((t) => (
          <button
            key={t.tipo}
            type="button"
            aria-pressed={tipos.has(t.tipo)}
            className={`com-filtro com-tipo-${t.tipo} ${tipos.has(t.tipo) ? "ativo" : ""}`}
            onClick={() => alternarTipo(t.tipo)}
          >
            <span aria-hidden="true">{t.icone}</span> {t.rotulo}
            <small>{contagem(t.tipo)}</small>
          </button>
        ))}
      </div>

      {eventos.erro && <p className="erro">{eventos.erro}</p>}
      <p className="resumo">
        {eventos.carregando && !eventos.dados
          ? "Carregando…"
          : `${lista.length} aviso(s) de ${dataBr(inicio)} a ${dataBr(fim)}${
              qtdEnviados ? ` · ${qtdEnviados} marcado(s) como enviado(s)` : ""
            }`}
      </p>

      {publico === "alunos" && proximaRfn && proximaRfn > fim && (
        <div className="aviso-robo">
          A próxima recuperação final tem prazo em <strong>{dataBr(proximaRfn)}</strong> (
          {textoFaltam(proximaRfn, hoje)}), depois deste período.{" "}
          <button
            type="button"
            className="link"
            onClick={() => setDias(diasEntre(inicio, proximaRfn) + 1)}
          >
            Ampliar o período até o prazo
          </button>{" "}
          para gerar o lembrete aos alunos.
        </div>
      )}

      {!eventos.carregando && lista.length === 0 && (
        <div className="cartao com-vazio">
          Nenhum aviso neste período. Aumente a projeção em “Próximos” ou confira o{" "}
          <Link to="/cronograma">cronograma</Link>.
        </div>
      )}

      {porDia.map(([dia, avisos]) => (
        <section key={dia} className="com-dia">
          <h2>
            {diaDaSemana(dia)}, {dataBr(dia)}
            <span className="resumo"> · {avisos.length} aviso(s)</span>
          </h2>
          <div className="com-grade">
            {avisos.map((c) => (
              <CartaoComunicado
                key={c.id}
                comunicado={c}
                texto={editados[c.id] ?? textoComunicado(c, nomeTurma, hoje)}
                editado={c.id in editados}
                nomeTurma={nomeTurma}
                hoje={hoje}
                docentes={docentesDe(c, equipe.dados)}
                grupo={grupoDe(c, equipe.dados)}
                enviado={enviados.has(c.id)}
                aoEditar={(t) => setEditados((atual) => ({ ...atual, [c.id]: t }))}
                aoRestaurar={() =>
                  setEditados((atual) => {
                    const { [c.id]: _, ...resto } = atual;
                    return resto;
                  })
                }
                aoMarcar={() => alternarEnviado(c.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

type Equipe = Awaited<ReturnType<typeof carregarEquipe>>;

/** Docentes e tutores da disciplina nas turmas do aviso (sem repetir). */
function docentesDe(c: Comunicado, equipe: Equipe | null): Docente[] {
  if (!equipe || c.publico !== "docentes") return [];
  const pessoas = new Map(equipe.docentes.map((d) => [d.id, d]));
  const vistos = new Map<string, Docente>();
  for (const v of [...equipe.vinculos].sort((a, b) => a.ordem - b.ordem)) {
    if (v.disciplina_codigo !== c.disciplina_codigo || !c.turmas.includes(v.turma_id)) continue;
    const p = pessoas.get(v.docente_id);
    if (p) vistos.set(p.id, p);
  }
  return [...vistos.values()].sort((a, b) =>
    a.papel === b.papel ? 0 : a.papel === "docente" ? -1 : 1,
  );
}

/** Código do grupo de WhatsApp da disciplina (o primeiro cadastrado entre as turmas do aviso). */
function grupoDe(c: Comunicado, equipe: Equipe | null): string | null {
  if (!equipe || c.publico !== "docentes") return null;
  return (
    equipe.ofertas.find(
      (o) =>
        o.disciplina_codigo === c.disciplina_codigo &&
        c.turmas.includes(o.turma_id) &&
        o.grupo_whatsapp,
    )?.grupo_whatsapp ?? null
  );
}

function CartaoComunicado({
  comunicado: c,
  texto,
  editado,
  nomeTurma,
  hoje,
  docentes,
  grupo,
  enviado,
  aoEditar,
  aoRestaurar,
  aoMarcar,
}: {
  comunicado: Comunicado;
  texto: string;
  editado: boolean;
  nomeTurma: (id: string) => string;
  hoje: string;
  docentes: Docente[];
  grupo: string | null;
  enviado: boolean;
  aoEditar: (texto: string) => void;
  aoRestaurar: () => void;
  aoMarcar: () => void;
}) {
  const [copiado, setCopiado] = useState(false);
  const info = infoComunicado(c.tipo);

  async function copiar() {
    await navigator.clipboard.writeText(texto);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  return (
    <article className={`cartao com-cartao com-tipo-${c.tipo} ${enviado ? "com-enviado" : ""}`}>
      <header>
        <span className="com-selo">
          <span aria-hidden="true">{info?.icone}</span> {info?.rotulo}
        </span>
        {c.publico === "alunos" ? (
          <>
            <h3>
              Recuperação final · prazo até {dataBr(c.prazo ?? c.data_inicio)}
              {textoFaltam(c.prazo ?? c.data_inicio, hoje) && (
                <span className="com-faltam"> ({textoFaltam(c.prazo ?? c.data_inicio, hoje)})</span>
              )}
            </h3>
            <p className="resumo">
              {c.turmas.map(nomeTurma).join(" · ")} — para os alunos inscritos na recuperação final
              de: {(c.disciplinas ?? []).map((d) => d.codigo).join(", ")}
            </p>
          </>
        ) : (
          <>
            <h3>
              <Link to={`/disciplinas/${c.disciplina_codigo}`} className="com-codigo">
                {c.disciplina_codigo}
              </Link>{" "}
              {c.disciplina}
            </h3>
            <p className="resumo">
              {c.turmas.map(nomeTurma).join(" · ")}
              {docentes.length > 0 && (
                <>
                  {" "}
                  — para{" "}
                  {docentes
                    .map((d) => `${d.nome}${d.papel === "tutor" ? " (tutor)" : ""}`)
                    .join(", ")}
                </>
              )}
            </p>
          </>
        )}
      </header>
      <textarea
        value={texto}
        onChange={(e) => aoEditar(e.target.value)}
        rows={texto.split("\n").length + 1}
        aria-label={`Texto do aviso: ${info?.rotulo ?? ""}`}
      />
      <div className="com-acoes">
        <button type="button" onClick={copiar}>
          {copiado ? "✓ Copiado" : "Copiar texto"}
        </button>
        <a
          className="botao-link secundario"
          href={`https://wa.me/?text=${encodeURIComponent(texto)}`}
          target="_blank"
          rel="noreferrer"
          title="Abre o WhatsApp com o texto pronto para escolher o grupo"
        >
          Enviar pelo WhatsApp ↗
        </a>
        {grupo && (
          <a
            className="botao-link secundario"
            href={`https://chat.whatsapp.com/${grupo}`}
            target="_blank"
            rel="noreferrer"
          >
            Abrir grupo ↗
          </a>
        )}
        {editado && (
          <button type="button" className="link" onClick={aoRestaurar}>
            Restaurar texto
          </button>
        )}
        <label className="opcao com-marcar">
          <input type="checkbox" checked={enviado} onChange={aoMarcar} />
          Enviado
        </label>
      </div>
    </article>
  );
}
