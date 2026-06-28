// Regla de criterio: prohíbe clases de color CRUDAS de la paleta Tailwind
// (utilidad-color-número, p. ej. `bg-gray-900`, `text-emerald-700`,
// `border-red-200`) fuera de la capa de tokens semánticos.
//
// Autoridad de la regla: docs/DESIGN_SYSTEM.md §0 ("consumir tokens por ROL,
// nunca un color concreto") y §2 (mapa token → utilidad semántica). El contrato
// que la enmarca vive en docs/CRITERIO.md. Esta regla NO define valores de color
// ni nombra tokens puntuales: sólo detecta el patrón crudo.
//
// Qué se considera crudo: una utilidad de color de Tailwind seguida de un nombre
// de color de la paleta default y un paso numérico (50–950), con o sin prefijo de
// variante (`hover:`, `dark:`, …) y con o sin sufijo de opacidad (`/50`). Las
// utilidades semánticas por rol (`bg-surface`, `text-fg`, `text-accent`,
// `border-line`, `*-pos`/`*-neg`/`*-warn`, `bg-win-soft`, …) NO matchean porque
// no llevan nombre-de-paleta + número.

const COLORS = [
  'slate', 'gray', 'zinc', 'neutral', 'stone',
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal',
  'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
].join('|');

const UTILITIES = [
  'bg', 'text', 'border', 'ring', 'ring-offset', 'from', 'via', 'to',
  'fill', 'stroke', 'divide', 'placeholder', 'decoration', 'outline',
  'accent', 'caret', 'shadow',
].join('|');

const STEPS = '50|100|200|300|400|500|600|700|800|900|950';

const RAW_COLOR = new RegExp(
  `\\b(?:${UTILITIES})-(?:${COLORS})-(?:${STEPS})\\b`,
);

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Prohíbe clases de color crudas de la paleta Tailwind fuera de la capa de tokens semánticos (DESIGN_SYSTEM.md §0/§2).',
      recommended: false,
    },
    schema: [],
    messages: {
      rawColor:
        'Color crudo de Tailwind «{{match}}»: usá una utilidad semántica por rol (bg-surface, text-fg, text-accent, border-line, *-pos/*-neg/*-warn…), no un color de la paleta. Ver docs/DESIGN_SYSTEM.md §2 y docs/CRITERIO.md.',
    },
  },
  create(context) {
    function check(node, raw) {
      if (typeof raw !== 'string') return;
      const m = raw.match(RAW_COLOR);
      if (m) {
        context.report({ node, messageId: 'rawColor', data: { match: m[0] } });
      }
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value && (node.value.cooked ?? node.value.raw));
      },
    };
  },
};

export default rule;
