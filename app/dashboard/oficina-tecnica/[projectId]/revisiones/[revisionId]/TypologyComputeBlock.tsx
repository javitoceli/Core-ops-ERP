'use client';

import { type ComputeSection, COST_TYPE_GROUP_LABEL } from '@/lib/constants';
import SubcategoryComputeSection, {
  type ManualItemRow,
  type CatalogData,
  type NewItemFields,
  type EditItemPatch,
} from './SubcategoryComputeSection';
import AddSectionForm from './AddSectionForm';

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
  sectionsOrigin: 'owned' | 'legacy_fallback' | 'empty';
  // ── Optimistic mutation handlers (lifted al RevisionWorkspace) ───────
  onItemCreate: (typologyId: string, subcategoryKey: string, fields: NewItemFields) => void;
  onItemEdit: (itemId: string, patch: EditItemPatch) => void;
  onItemDelete: (itemId: string) => void;
  onItemRetryCreate: (tempId: string) => void;
  onItemDiscardDraft: (tempId: string) => void;
  onItemDismissError: (itemId: string) => void;
  /** Fase 2.B — cambio de receta pinneada en un budget_item composite. */
  onItemRecipeChange?: (itemId: string, recipeId: string) => void;
  onVariosChanged: (sectionId: string, pct: number) => void;
  allRevisionItems?: ManualItemRow[];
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
  sectionsOrigin,
  onItemCreate,
  onItemEdit,
  onItemDelete,
  onItemRetryCreate,
  onItemDiscardDraft,
  onItemDismissError,
  onItemRecipeChange,
  onVariosChanged,
  allRevisionItems,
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

  const usedCategoryIds = new Set(
    computeSections.map((s) => s.catalogCategoryId).filter((id): id is string => !!id),
  );
  const availableCategories = catalogData?.categories ?? [];

  if (computeSections.length === 0) {
    // sectionsOrigin === 'empty' → revisión sin secciones declaradas
    return (
      <div className="space-y-3">
        <div className="rounded-lg border border-dashed border-gray-200 px-6 py-8 text-center text-sm text-gray-500">
          <p className="font-medium text-gray-700">Esta revisión no tiene secciones de cómputo.</p>
          <p className="mt-2 text-xs text-gray-500 max-w-md mx-auto">
            Podés agregar una sección desde una categoría del Catálogo, o duplicar
            una revisión existente para heredar sus secciones.
          </p>
        </div>
        <AddSectionForm
          projectId={projectId}
          revisionId={revisionId}
          categories={availableCategories}
          usedCategoryIds={usedCategoryIds}
          locked={locked}
        />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">
          Cómputo
        </p>
        {sectionsOrigin === 'legacy_fallback' && (
          <span className="text-[10px] font-medium border rounded px-1.5 py-0.5 text-amber-700 bg-amber-50 border-amber-200">
            Legacy — plantilla no asignada
          </span>
        )}
        {sectionsOrigin !== 'legacy_fallback' && (
          <div className="ml-auto">
            <AddSectionForm
              projectId={projectId}
              revisionId={revisionId}
              categories={availableCategories}
              usedCategoryIds={usedCategoryIds}
              locked={locked}
            />
          </div>
        )}
      </div>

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
                    sectionId={sec.sectionId ?? null}
                    variosPct={sec.variosPct ?? 0}
                    costType={sec.costType}
                    onItemCreate={onItemCreate}
                    onItemEdit={onItemEdit}
                    onItemDelete={onItemDelete}
                    onItemRetryCreate={onItemRetryCreate}
                    onItemDiscardDraft={onItemDiscardDraft}
                    onItemDismissError={onItemDismissError}
                    onItemRecipeChange={onItemRecipeChange}
                    onVariosChanged={onVariosChanged}
                    allRevisionItems={allRevisionItems}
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
