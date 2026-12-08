'use client';

import { useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { BackIcon } from '@/shared/lib/icons';
import { Alert, Badge, ButtonLink, Card, CardBody, EmptyState, Skeleton } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { useEquipment } from '../api/equipment.queries';
import { EQUIPMENT_STATUS_TONE } from '../model/equipment-display';
import { EquipmentEditor } from './equipment-drawer';
import { EquipmentPlanning, type WorksitePicker } from './equipment-planning';

/**
 * A machine's own page, `/settings/equipment/[id]`: its form and its
 * planning, which left the drawers for room. Upkeep and documents will come
 * here too.
 *
 * Without `equipment:manage`, the machine is read, not edited.
 */
export function EquipmentDetailPage({ id, WorksitePicker }: { id: string; WorksitePicker?: WorksitePicker }) {
  const t = useTranslations('equipment');
  const tStatus = useTranslations('equipmentStatus');
  const tMethod = useTranslations('acquisitionMethod');
  const canManage = usePermission(Permission.EQUIPMENT_MANAGE);
  const machine = useEquipment(id);

  return (
    <section className="flex flex-col gap-section">
      <ButtonLink href="/settings/equipment" variant="ghost" size="sm" className="-ms-3 w-fit">
        <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
        {t('title')}
      </ButtonLink>
      {machine.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : machine.isError ? (
        machine.error instanceof ApiError && machine.error.status === 404 ? (
          <EmptyState title={t('notFound')} />
        ) : (
          <Alert tone="danger">{t('machineLoadError')}</Alert>
        )
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{machine.data.designation}</h1>
            {machine.data.fleetNumber && <span className="font-mono text-sm text-fg-muted">{machine.data.fleetNumber}</span>}
            <Badge tone={EQUIPMENT_STATUS_TONE[machine.data.status]} dot>
              {tStatus(machine.data.status)}
            </Badge>
          </header>
          {canManage ? (
            <EquipmentEditor equipment={machine.data} />
          ) : (
            <Card>
              <CardBody className="text-sm text-fg-muted">{tMethod(machine.data.acquisitionMethod)}</CardBody>
            </Card>
          )}
          <EquipmentPlanning equipment={machine.data} WorksitePicker={WorksitePicker} />
        </>
      )}
    </section>
  );
}
