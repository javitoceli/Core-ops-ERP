#!/usr/bin/env node
// ============================================================================
// switch-supabase-env.mjs — apunta dev y E2E a Supabase LOCAL u HOSTED.
//
//   node scripts/db/switch-supabase-env.mjs local    (npm run env:local)
//   node scripts/db/switch-supabase-env.mjs hosted   (npm run env:hosted)
//   node scripts/db/switch-supabase-env.mjs status   (npm run env:status)
//
// Qué gestiona (solo estas claves; el resto de los archivos queda intacto):
//   .env.local       → NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
//                      DATABASE_URL
//   .env.test.local  → SUPABASE_SERVICE_ROLE_KEY (si el archivo existe)
//
// `local` lee los valores reales de la instancia local vía `supabase status`
// (requiere `supabase start` previo). Antes de pisar nada, guarda el perfil
// hosted vigente en .env.hosted.local (gitignoreado) si aún no existe.
// `hosted` restaura ese perfil. Egress: con `local` activo, NINGUNA corrida
// normal de dev/E2E pega a la nube; los scripts de migración (DATABASE_URL)
// también apuntan al local — para migrar el hosted, `npm run env:hosted`
// primero (cambio consciente, no accidental).
// ============================================================================

import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_LOCAL = path.join(ROOT, '.env.local');
const ENV_TEST = path.join(ROOT, '.env.test.local');
const ENV_HOSTED = path.join(ROOT, '.env.hosted.local');

const MANAGED_ENV_LOCAL = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'DATABASE_URL'];
const MANAGED_ENV_TEST = ['SUPABASE_SERVICE_ROLE_KEY'];

function readVars(file) {
  const vars = {};
  if (!fs.existsSync(file)) return vars;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    vars[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return vars;
}

/** Reemplaza (o agrega) claves en un .env preservando el resto de las líneas. */
function patchEnvFile(file, updates) {
  const keys = Object.keys(updates).filter((k) => updates[k] != null);
  if (keys.length === 0) return;
  let lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const pending = new Set(keys);
  lines = lines.map((line) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return line;
    const eq = t.indexOf('=');
    if (eq < 1) return line;
    const key = t.slice(0, eq).trim();
    if (pending.has(key)) {
      pending.delete(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });
  for (const key of pending) lines.push(`${key}=${updates[key]}`);
  fs.writeFileSync(file, lines.join('\n').replace(/\n*$/, '\n'), 'utf8');
}

function isLocalUrl(url) {
  return /127\.0\.0\.1|localhost/.test(url ?? '');
}

function currentTarget() {
  const url = readVars(ENV_LOCAL).NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!url) return 'desconocido (sin NEXT_PUBLIC_SUPABASE_URL)';
  return isLocalUrl(url) ? `LOCAL (${url})` : `HOSTED (${new URL(url).host})`;
}

/** Lee URL/keys de la instancia local corriendo, vía `supabase status`. */
function localProfile() {
  let raw;
  try {
    raw = execSync('npx supabase status --output json', {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    console.error('No se pudo leer `supabase status`. ¿Docker corriendo? ¿`npm run db:start` previo?');
    console.error(String(e.message ?? e).split('\n')[0]);
    process.exit(1);
  }
  // En errores, nunca volcar el output crudo: contiene ANON_KEY/SERVICE_ROLE_KEY.
  const redacted = () => raw.replace(/("?\w*KEY"?\s*[:=]\s*"?)[^",\s}]+/gi, '$1<redacted>');
  // El CLI puede loguear líneas antes del JSON: aislar el primer objeto.
  const jsonStart = raw.indexOf('{');
  if (jsonStart < 0) {
    console.error('Salida inesperada de `supabase status --output json`:\n' + redacted());
    process.exit(1);
  }
  const status = JSON.parse(raw.slice(jsonStart));
  // Tolerar variantes de nombre entre versiones del CLI.
  const pick = (...names) => {
    for (const n of names) {
      const hit = Object.keys(status).find((k) => k.toLowerCase() === n.toLowerCase());
      if (hit && status[hit]) return String(status[hit]);
    }
    return null;
  };
  const apiUrl = pick('API_URL');
  const anonKey = pick('ANON_KEY');
  const serviceKey = pick('SERVICE_ROLE_KEY');
  const dbUrl = pick('DB_URL');
  if (!apiUrl || !anonKey || !dbUrl) {
    console.error('`supabase status` no devolvió API_URL/ANON_KEY/DB_URL. Salida:\n' + redacted());
    process.exit(1);
  }
  return { apiUrl, anonKey, serviceKey, dbUrl };
}

function snapshotHostedProfile() {
  if (fs.existsSync(ENV_HOSTED)) return;
  const cur = readVars(ENV_LOCAL);
  const test = readVars(ENV_TEST);
  if (!cur.NEXT_PUBLIC_SUPABASE_URL || isLocalUrl(cur.NEXT_PUBLIC_SUPABASE_URL)) {
    console.error(
      'No existe .env.hosted.local y el .env.local actual no apunta a hosted: ' +
      'no hay perfil hosted que preservar. Crealo a mano si hace falta.',
    );
    process.exit(1);
  }
  const lines = [
    '# Perfil HOSTED guardado por switch-supabase-env.mjs (gitignoreado).',
    '# Restaurar con: npm run env:hosted',
    `NEXT_PUBLIC_SUPABASE_URL=${cur.NEXT_PUBLIC_SUPABASE_URL}`,
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${cur.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''}`,
    `DATABASE_URL=${cur.DATABASE_URL ?? ''}`,
  ];
  if (test.SUPABASE_SERVICE_ROLE_KEY) {
    lines.push(`SUPABASE_SERVICE_ROLE_KEY=${test.SUPABASE_SERVICE_ROLE_KEY}`);
  }
  fs.writeFileSync(ENV_HOSTED, lines.join('\n') + '\n', 'utf8');
  console.log(`Perfil hosted preservado en ${path.basename(ENV_HOSTED)}.`);
}

const mode = process.argv[2];

if (mode === 'status') {
  console.log(`Supabase activo: ${currentTarget()}`);
} else if (mode === 'local') {
  snapshotHostedProfile();
  const p = localProfile();
  patchEnvFile(ENV_LOCAL, {
    NEXT_PUBLIC_SUPABASE_URL: p.apiUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: p.anonKey,
    DATABASE_URL: p.dbUrl,
  });
  if (fs.existsSync(ENV_TEST) && p.serviceKey) {
    patchEnvFile(ENV_TEST, { SUPABASE_SERVICE_ROLE_KEY: p.serviceKey });
  }
  console.log(`Listo: dev y E2E apuntan a LOCAL (${p.apiUrl}).`);
  console.log('Reiniciá `npm run dev` si estaba corriendo.');
} else if (mode === 'hosted') {
  if (!fs.existsSync(ENV_HOSTED)) {
    console.error('.env.hosted.local no existe: no hay perfil hosted guardado para restaurar.');
    process.exit(1);
  }
  const h = readVars(ENV_HOSTED);
  patchEnvFile(ENV_LOCAL, {
    NEXT_PUBLIC_SUPABASE_URL: h.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: h.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    DATABASE_URL: h.DATABASE_URL,
  });
  if (fs.existsSync(ENV_TEST) && h.SUPABASE_SERVICE_ROLE_KEY) {
    patchEnvFile(ENV_TEST, { SUPABASE_SERVICE_ROLE_KEY: h.SUPABASE_SERVICE_ROLE_KEY });
  }
  console.log(`Listo: dev y E2E apuntan a HOSTED (${new URL(h.NEXT_PUBLIC_SUPABASE_URL).host}).`);
  console.log('Reiniciá `npm run dev` si estaba corriendo.');
} else {
  console.log('Uso: node scripts/db/switch-supabase-env.mjs <local|hosted|status>');
  process.exit(mode ? 1 : 0);
}
