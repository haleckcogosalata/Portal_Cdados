import { useEffect, useMemo, useRef, useState } from "react";
import type { LogColeta, NivelLog } from "../../lib/tipos";

type Filtro = "Todos" | "Sucesso" | "Avisos" | "Falhas" | "Erros";
const FILTROS: Filtro[] = ["Todos", "Sucesso", "Avisos", "Falhas", "Erros"];
const LIMITE_LINHAS = 3000;

/** Texto curto do problema, sem marcadores nem emojis (usado no "Filtrar problema"). */
function resumoProblema(mensagem: string): string {
  const limpo = mensagem
    .replace(/\[ERRO\]|\[AVISO\]/g, "")
    .replace(/⚠️?|⛔|❌|✅|ℹ️?/gu, "")
    .trim();
  return limpo.length > 80 ? `${limpo.slice(0, 77)}...` : limpo;
}

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Log da coleta com os mesmos filtros da central antiga: por resultado (sucesso/aviso/falha/erro),
 * por problema e por busca. Os filtros valem para o bloco inteiro do aluno (ou curso): um aluno com
 * uma falha some do filtro "Sucesso" por completo.
 */
export function VisualizadorLog({
  logs,
  seguir,
  nomeArquivo,
}: {
  logs: LogColeta[];
  seguir: boolean;
  nomeArquivo: string;
}) {
  const [filtro, setFiltro] = useState<Filtro>("Todos");
  const [problema, setProblema] = useState("Todos");
  const [busca, setBusca] = useState("");
  const fim = useRef<HTMLDivElement>(null);

  const { niveisPorBloco, problemasPorBloco, problemas } = useMemo(() => {
    const niveis = new Map<string, Set<NivelLog>>();
    const porBloco = new Map<string, Set<string>>();
    const todos = new Set<string>();
    for (const l of logs) {
      if (!l.contexto) continue;
      niveis.set(l.contexto, (niveis.get(l.contexto) ?? new Set()).add(l.nivel));
      if (l.nivel === "erro" || l.nivel === "falha" || l.nivel === "aviso") {
        const r = resumoProblema(l.mensagem);
        if (!r) continue;
        todos.add(r);
        porBloco.set(l.contexto, (porBloco.get(l.contexto) ?? new Set()).add(r));
      }
    }
    return {
      niveisPorBloco: niveis,
      problemasPorBloco: porBloco,
      problemas: ["Todos", ...[...todos].sort()],
    };
  }, [logs]);

  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim());
    return logs.filter((l) => {
      if (filtro !== "Todos" && !l.contexto) return false;
      const niveis = l.contexto ? niveisPorBloco.get(l.contexto) : new Set<NivelLog>([l.nivel]);
      const tem = (n: NivelLog) => niveis?.has(n) ?? false;
      if (filtro === "Sucesso" && (tem("erro") || tem("falha"))) return false;
      if (filtro === "Avisos" && !tem("aviso")) return false;
      if (filtro === "Falhas" && !tem("falha")) return false;
      if (filtro === "Erros" && !tem("erro")) return false;
      if (problema !== "Todos" && !(l.contexto && problemasPorBloco.get(l.contexto)?.has(problema)))
        return false;
      if (
        termo &&
        !semAcento(l.mensagem).includes(termo) &&
        !semAcento(l.contexto ?? "").includes(termo)
      )
        return false;
      return true;
    });
  }, [logs, filtro, problema, busca, niveisPorBloco, problemasPorBloco]);

  const exibidas = visiveis.length > LIMITE_LINHAS ? visiveis.slice(-LIMITE_LINHAS) : visiveis;

  useEffect(() => {
    if (seguir && exibidas.length > 0) fim.current?.scrollIntoView({ block: "end" });
  }, [seguir, exibidas.length]);

  function baixar() {
    const texto = logs
      .map((l) => `${new Date(l.criado_em).toLocaleTimeString("pt-BR")} [${l.nivel}] ${l.mensagem}`)
      .join("\n");
    const url = URL.createObjectURL(new Blob([texto], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nomeArquivo;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="visualizador">
      <div className="barra">
        <fieldset className="segmentos">
          <legend className="so-leitor">Filtrar log por resultado</legend>
          {FILTROS.map((f) => (
            <button
              key={f}
              type="button"
              className={f === filtro ? "ativo" : undefined}
              aria-pressed={f === filtro}
              onClick={() => setFiltro(f)}
            >
              {f}
            </button>
          ))}
        </fieldset>
        <label className="opcao">
          Problema
          <select value={problema} onChange={(e) => setProblema(e.target.value)}>
            {problemas.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <input
          type="search"
          placeholder="Buscar no log…"
          aria-label="Buscar no log"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <button type="button" className="secundario" onClick={baixar} disabled={logs.length === 0}>
          Baixar .txt
        </button>
        <span className="resumo">
          {visiveis.length} de {logs.length} linhas
        </span>
      </div>
      <div className="log">
        {logs.length === 0 && <span className="vazio">Sem registros.</span>}
        {visiveis.length > exibidas.length && (
          <div className="vazio">
            Mostrando as últimas {LIMITE_LINHAS} linhas. Baixe o .txt para ver tudo.
          </div>
        )}
        {exibidas.map((l) => (
          <div key={l.id} className={`linha-log nv-${l.nivel}`}>
            <time>{new Date(l.criado_em).toLocaleTimeString("pt-BR")}</time> {l.mensagem}
          </div>
        ))}
        <div ref={fim} />
      </div>
    </div>
  );
}
