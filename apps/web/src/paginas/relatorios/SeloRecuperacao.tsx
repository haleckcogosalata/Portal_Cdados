import type { LinhaDivergencia } from "@cdados/core";
import { fmtNota } from "../../lib/formato";

/** Aviso ao lado da nota do Moodle que veio do curso "<disciplina> - Recuperação". */
export function SeloRecuperacao({ detalhe }: { detalhe?: string }) {
  return (
    <span
      className="selo rel-selo-rec"
      title={`Nota do curso de recuperação final da disciplina no Moodle${detalhe ? `. ${detalhe}` : ""}`}
    >
      rec. final
    </span>
  );
}

/**
 * Selo de uma linha dos relatórios de notas: a nota mostrada veio da recuperação final, ou o aluno
 * fez a recuperação final mas foi melhor no curso normal. Nada se não tem nota na recuperação.
 */
export function SeloNotaRecuperacao({ d }: { d: LinhaDivergencia }) {
  if (d.moodle_recuperacao_final === null) return null;
  if (d.da_recuperacao_final)
    return (
      <SeloRecuperacao
        detalhe={
          d.moodle_normal === null
            ? "Sem nota no curso normal"
            : `No curso normal: ${fmtNota(d.moodle_normal)}`
        }
      />
    );
  return (
    <span
      className="selo rel-selo-rec menor"
      title="Fez a recuperação final, mas a nota não foi maior que a do curso normal, que é a mostrada"
    >
      fez rec. final: {fmtNota(d.moodle_recuperacao_final)}
    </span>
  );
}
