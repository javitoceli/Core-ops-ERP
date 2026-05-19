// Selectores robustos compartidos entre specs E2E.
// Preferencia: data-testid > role > text. Texto solo cuando el resto no aplica.

import type { Page, Locator } from '@playwright/test';

export const TID = {
  compositeIcon: 'composite-icon',
  recipeSelectorTrigger: 'recipe-selector-trigger',
  compositeTooltip: 'composite-tooltip',
  compositeComponentRow: 'composite-component-row',
} as const;

export function compositeIcon(page: Page): Locator {
  return page.getByTestId(TID.compositeIcon);
}

export function recipeSelectorTrigger(page: Page): Locator {
  return page.getByTestId(TID.recipeSelectorTrigger);
}

export function compositeTooltip(page: Page): Locator {
  return page.getByTestId(TID.compositeTooltip);
}

export function compositeComponentRows(page: Page): Locator {
  return page.getByTestId(TID.compositeComponentRow);
}
