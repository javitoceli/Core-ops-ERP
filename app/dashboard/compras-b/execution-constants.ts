// Umbrales de diferencia (V1.9). Compartidos entre cliente y server.
// Server importa estas constantes en actions.ts; cliente para mostrar en UI.
export const DIFF_MINOR_PCT  = 2;
export const DIFF_MINOR_ARS  = 50_000;
export const DIFF_MAJOR_PCT  = 10;
export const DIFF_MAJOR_ARS  = 500_000;

export function classifyDiff(approved: number, actual: number): {
  diff: number; pct: number; level: 'minor' | 'medium' | 'major';
} {
  const diff = actual - approved;
  const abs  = Math.abs(diff);
  const pct  = approved > 0 ? (diff / approved) * 100 : 0;
  const absPct = Math.abs(pct);
  let level: 'minor' | 'medium' | 'major';
  if (absPct > DIFF_MAJOR_PCT || abs > DIFF_MAJOR_ARS)      level = 'major';
  else if (absPct > DIFF_MINOR_PCT || abs > DIFF_MINOR_ARS) level = 'medium';
  else                                                        level = 'minor';
  return { diff: Math.round(diff * 100) / 100, pct: Math.round(pct * 100) / 100, level };
}
