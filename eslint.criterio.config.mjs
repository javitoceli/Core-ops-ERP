// Config de ENFORCEMENT de criterio — AISLADA del lint general (`next lint`).
//
// Por qué separada: estas reglas son `error` y deben fallar SÓLO ante código
// nuevo. Para no romper el `npm run lint` existente sobre los desvíos
// preexistentes (que se limpian cuando se re-skinee cada área), el baseline de
// los desvíos actuales se congela en `eslint-suppressions.json` (generado con
// `eslint --config eslint.criterio.config.mjs --suppress-all`). Subsiguientes
// corridas sólo fallan ante violaciones NUEVAS. El baseline es área-agnóstico:
// no nombra áreas exentas (no envenena pasadas futuras); se poda solo a medida
// que se corrigen los desvíos.
//
// Se corre vía `npm run lint:criterio` dentro de la validación por tanda, junto
// a lint/tsc/build. Ver docs/CRITERIO.md (Pieza 3 / gate de cierre).

import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import nextPlugin from '@next/eslint-plugin-next';
import noRawColorClasses from './eslint-rules/no-raw-color-classes.mjs';

export default [
  { ignores: ['**/node_modules/**', '**/.next/**', '**/dist/**', '**/*.d.ts'] },
  {
    files: [
      'app/**/*.{ts,tsx}',
      'lib/**/*.{ts,tsx}',
      'components/**/*.{ts,tsx}',
      'types/**/*.{ts,tsx}',
    ],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    // Los `// eslint-disable` del repo apuntan a reglas que esta config no
    // habilita (sólo enforce criterio); no marcar esos directivos como "no usados".
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    plugins: {
      // Plugins registrados SÓLO para que los `// eslint-disable` inline del repo
      // (que referencian estas reglas) resuelvan; NO se habilita ninguna de sus
      // reglas — esta config sólo enforce las dos de criterio de abajo.
      '@typescript-eslint': tsPlugin,
      'react-hooks': reactHooks,
      '@next/next': nextPlugin,
      criterio: { rules: { 'no-raw-color-classes': noRawColorClasses } },
    },
    rules: {
      // Color crudo de paleta fuera de la capa de tokens (DESIGN_SYSTEM §0/§2).
      'criterio/no-raw-color-classes': 'error',
      // Diálogos nativos prohibidos (CLAUDE.md: usar modal in-app, useConfirmModal).
      'no-alert': 'error',
    },
  },
];
