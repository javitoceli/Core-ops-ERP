#!/usr/bin/env node
// ============================================================================
// bootstrap-local-admin.mjs — garantiza un usuario admin con credenciales
// VÁLIDAS en el Supabase LOCAL, idempotente, para que el login local funcione
// de verdad después de cada `db:reset`.
//
//   node scripts/db/bootstrap-local-admin.mjs   (npm run db:bootstrap-admin)
//
// Por qué existe. El seed (`supabase/seed.sql`, gitignoreado) importa los
// usuarios auth con el hash de contraseña del hosted; si ese hash no abre con la
// contraseña esperada, el login local queda roto tras cada reset. Este script
// fija la contraseña por el **Auth Admin API de gotrue** (encrypted_password
// bien formado + email_confirmed_at), NO con un INSERT/UPDATE crudo en
// auth.users. Verifica el login real (grant_type=password) antes de terminar.
//
// Seguridad. Habla SIEMPRE con el stack LOCAL en ejecución (lee API_URL y las
// keys de `supabase status`), nunca con el hosted: no puede pisar credenciales
// de la nube por más que el perfil env activo sea hosted.
//
// Credenciales. Email/contraseña salen de .env.test.local
// (TEST_USER_EMAIL / TEST_USER_PASSWORD); si faltan, usa los defaults del
// runbook (docs/LOCAL_SUPABASE.md). El usuario debe tener su fila en
// organization_members (la trae el seed) para caer en /dashboard y no /setup;
// este script NO crea esa membership.
// ============================================================================

import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_TEST = path.join(ROOT, '.env.test.local');

// Defaults del runbook (sólo se usan si .env.test.local no los define).
const DEFAULT_EMAIL = 'iec.cao2026@gmail.com';
const DEFAULT_PASSWORD = 'prueba321';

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

/** Lee API_URL / ANON_KEY / SERVICE_ROLE_KEY del stack local corriendo. */
function localStack() {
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
  const jsonStart = raw.indexOf('{');
  if (jsonStart < 0) {
    console.error('Salida inesperada de `supabase status --output json`.');
    process.exit(1);
  }
  const status = JSON.parse(raw.slice(jsonStart));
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
  if (!apiUrl || !anonKey || !serviceKey) {
    console.error('`supabase status` no devolvió API_URL/ANON_KEY/SERVICE_ROLE_KEY.');
    process.exit(1);
  }
  if (!/127\.0\.0\.1|localhost/.test(apiUrl)) {
    console.error(`API_URL no es local (${apiUrl}). Abortando por seguridad.`);
    process.exit(1);
  }
  return { apiUrl, anonKey, serviceKey };
}

async function main() {
  const test = readVars(ENV_TEST);
  const email = test.TEST_USER_EMAIL || DEFAULT_EMAIL;
  const password = test.TEST_USER_PASSWORD || DEFAULT_PASSWORD;
  const { apiUrl, anonKey, serviceKey } = localStack();
  const admin = `${apiUrl}/auth/v1/admin/users`;
  const svcHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  // 1) Buscar el usuario por email entre los usuarios auth del stack local.
  const listRes = await fetch(`${admin}?per_page=200`, { headers: svcHeaders });
  if (!listRes.ok) {
    console.error(`Admin API list falló: HTTP ${listRes.status}`);
    process.exit(1);
  }
  const listed = await listRes.json();
  const users = Array.isArray(listed) ? listed : (listed.users ?? []);
  const existing = users.find((u) => (u.email ?? '').toLowerCase() === email.toLowerCase());

  // 2) Fijar contraseña + confirmar email (PUT si existe; POST si no).
  if (existing) {
    const res = await fetch(`${admin}/${existing.id}`, {
      method: 'PUT',
      headers: svcHeaders,
      body: JSON.stringify({ password, email_confirm: true }),
    });
    if (!res.ok) {
      console.error(`Reset de contraseña falló: HTTP ${res.status} — ${await res.text()}`);
      process.exit(1);
    }
    console.log(`Contraseña fijada para ${email} (usuario existente).`);
  } else {
    const res = await fetch(admin, {
      method: 'POST',
      headers: svcHeaders,
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (!res.ok) {
      console.error(`Alta de usuario falló: HTTP ${res.status} — ${await res.text()}`);
      process.exit(1);
    }
    console.log(`Usuario ${email} creado. ⚠ Sin fila en organization_members: el seed`);
    console.log('   debe proveerla, si no el login redirige a /setup.');
  }

  // 3) Verificar el login REAL (mismo endpoint que signInWithPassword de la app).
  const tokenRes = await fetch(`${apiUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const tok = await tokenRes.json();
  if (!tokenRes.ok || !tok.access_token) {
    console.error(`Verificación de login FALLÓ: ${JSON.stringify(tok)}`);
    process.exit(1);
  }

  console.log('');
  console.log('✓ Admin local listo y login verificado:');
  console.log(`   email:       ${email}`);
  console.log(`   contraseña:  ${password}`);
  console.log(`   instancia:   ${apiUrl}`);
}

main().catch((e) => {
  console.error('bootstrap-local-admin: error inesperado:', e?.message ?? e);
  process.exit(1);
});
