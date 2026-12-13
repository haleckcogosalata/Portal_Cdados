export const NOTA_MINIMA = 7;

export function fmtNota(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export function fmtData(iso: string | null | undefined): string {
  if (!iso) return "";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/** "dd/mm" para cabeçalhos compactos. */
export function fmtDiaMes(iso: string | null | undefined): string {
  return iso ? fmtData(iso).slice(0, 5) : "";
}

/** Tempo decorrido de forma curta: "3 dias", "5 h", "2 anos". */
export function fmtDecorrido(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined) return "Nunca";
  const dias = Math.floor(segundos / 86400);
  if (dias >= 365) return `${Math.floor(dias / 365)} ${dias >= 730 ? "anos" : "ano"}`;
  if (dias >= 1) return `${dias} ${dias === 1 ? "dia" : "dias"}`;
  const horas = Math.floor(segundos / 3600);
  if (horas >= 1) return `${horas} h`;
  return `${Math.max(1, Math.floor(segundos / 60))} min`;
}

/** Data de hoje no fuso local, "AAAA-MM-DD" (comparável como texto com as datas do banco). */
export function hojeIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export function linkWhatsapp(numero: string | null | undefined): string | null {
  const digitos = (numero ?? "").replace(/\D/g, "");
  return digitos ? `https://wa.me/${digitos}` : null;
}

export function periodoJanela(inicio: string | null, fim: string | null): string {
  if (!inicio && !fim) return "Não se aplica";
  return `${fmtDiaMes(inicio)} a ${fmtDiaMes(fim)}`;
}

/** Duração em texto curto: "45 s", "3 min 05 s", "1 h 02 min". */
export function fmtDuracao(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** Momento legível: "20/11/2026 às 14:33" (só a data, se vier sem horário). */
export function fmtMomento(iso: string | null | undefined): string {
  if (!iso) return "";
  if (iso.length <= 10) return fmtData(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const data = d.toLocaleDateString("pt-BR");
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${data} às ${hora}`;
}

export function fmtDataHora(iso: string | null | undefined): string {
  return iso
    ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" })
    : "";
}
