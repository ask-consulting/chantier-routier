'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { MaterialUnit } from '@chantia/shared';
import { Select } from '@/shared/ui';
import { useMaterialCatalog, useOwnMaterials } from '../api/materials.queries';
import { choicesOf, labelOf } from '../model/materials';

export interface PickedMaterial {
  id: string;
  label: string;
  unit: MaterialUnit;
}

/**
 * A category, then a material in it — the catalog's and the company's own.
 * For other features that need one, handed over by their route.
 */
export function MaterialPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (picked: PickedMaterial | null) => void;
}) {
  const t = useTranslations('materials');
  const locale = useLocale();
  const catalog = useMaterialCatalog();
  const own = useOwnMaterials();
  const [categoryId, setCategoryId] = useState('');
  const categories = catalog.data ?? [];
  const choices = choicesOf(categories, own.data ?? [], categoryId, locale);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Select
        label={t('category')}
        options={[
          { value: '', label: t('pickCategory') },
          ...categories.map((category) => ({ value: category.id, label: labelOf(category, locale) })),
        ]}
        value={categoryId}
        onChange={(event) => {
          setCategoryId(event.target.value);
          onChange(null);
        }}
      />
      <Select
        label={t('material')}
        disabled={categoryId === ''}
        options={[
          { value: '', label: t('pickMaterial') },
          ...choices.map((choice) => ({
            value: choice.id,
            label: choice.own ? `${choice.label} · ${t('own')}` : choice.label,
          })),
        ]}
        value={value}
        onChange={(event) => {
          const choice = choices.find((candidate) => candidate.id === event.target.value);
          onChange(choice ? { id: choice.id, label: choice.label, unit: choice.unit } : null);
        }}
      />
    </div>
  );
}
