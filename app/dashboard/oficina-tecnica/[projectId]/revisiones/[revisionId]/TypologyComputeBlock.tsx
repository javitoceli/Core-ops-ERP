'use client';

import { COMPUTE_TEMPLATE_DEFAULT } from '@/lib/constants';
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
}: Props) {
  // Agrupar items por subcategory_key (ítems sin key quedan fuera de la plantilla actual)
  const itemsBySubKey: Record<string, ManualItemRow[]> = {};
  for (const item of items) {
    const k = item.subcategory_key ?? '_unclassified';
    (itemsBySubKey[k] ??= []).push(item);
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-3">
        Cómputo
      </p>

      <div className="space-y-4">
        {COMPUTE_TEMPLATE_DEFAULT.map((group) => (
          <div key={group.id}>
            <p className="text-xs font-semibold text-gray-600 mb-1.5">{group.label}</p>
            <div className="space-y-1">
              {group.subcategories.map((sub) => (
                <SubcategoryComputeSection
                  key={sub.id}
                  subcategoryKey={sub.id}
                  subcategoryLabel={sub.label}
                  items={itemsBySubKey[sub.id] ?? []}
                  projectId={projectId}
                  revisionId={revisionId}
                  typologyId={typologyId}
                  levelMultiplier={levelMultiplier}
                  typologyMultiplier={typologyMultiplier}
                  locked={locked}
                  catalogData={catalogData}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
