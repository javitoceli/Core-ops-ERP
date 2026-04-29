'use client';

import { type ComputeSection, COST_TYPE_GROUP_LABEL } from '@/lib/constants';
import SubcategoryComputeSection, { type ManualItemRow, type CatalogData } from './SubcategoryComputeSection';

type Props = {
  projectId: string;
  revisionId: string;
  typologyId: string;
  levelMultiplier: number;
  typologyMultiplier: number;
  items: ManualItemRow[];
  locked: boolean;
  catalogData: CatalogData | null;
  computeSections: ComputeSection[];
};

export default function TypologyComputeBlock({
  projectId,
  revisionId,
  typologyId,
  levelMultiplier,
  typologyMultiplier,
  items,
  locked,
  catalogData,
  computeSections,
}: Props) {
  // Agrupar items por subcategory_key
  const itemsBySubKey: Record<string, ManualItemRow[]> = {};
  for (const item of items) {
    const k = item.subcategory_key ?? '_unclassified';
    (itemsBySubKey[k] ??= []).push(item);
  }

  // Agrupar secciones por costType preservando el orden de aparición
  const groupOrder: string[] = [];
  const sectionsByGroup: Record<string, ComputeSection[]> = {};
  for (const sec of computeSections) {
    if (!sectionsByGroup[sec.costType]) {
      groupOrder.push(sec.costType);
      sectionsByGroup[sec.costType] = [];
    }
    sectionsByGroup[sec.costType].push(sec);
  }

  if (computeSections.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-gray-200 py-10 text-center text-sm text-gray-400">
        Sin plantilla de cómputo configurada.{' '}
        <span className="text-xs">
          Creá categorías en Catálogo y ejecutá{' '}
          <code className="font-mono text-gray-500">create_default_iec_template(org_id)</code> en Supabase.
        </span>
      </div>
    );
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-3">
        Cómputo
      </p>

      <div className="space-y-4">
        {groupOrder.map((costType) => {
          const secs = sectionsByGroup[costType];
          const groupLabel = COST_TYPE_GROUP_LABEL[costType as keyof typeof COST_TYPE_GROUP_LABEL]
            ?? costType;
          return (
            <div key={costType}>
              <p className="text-xs font-semibold text-gray-600 mb-1.5">{groupLabel}</p>
              <div className="space-y-1">
                {secs.map((sec) => (
                  <SubcategoryComputeSection
                    key={sec.key}
                    subcategoryKey={sec.key}
                    subcategoryLabel={sec.label}
                    items={itemsBySubKey[sec.key] ?? []}
                    projectId={projectId}
                    revisionId={revisionId}
                    typologyId={typologyId}
                    levelMultiplier={levelMultiplier}
                    typologyMultiplier={typologyMultiplier}
                    locked={locked}
                    catalogData={catalogData}
                    catalogCategoryId={sec.catalogCategoryId}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
