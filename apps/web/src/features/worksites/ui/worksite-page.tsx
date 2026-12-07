"use client";

import { useState, type ComponentType } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Permission } from "@chantia/shared";
import { ApiError } from "@/shared/api/http-client";
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
} from "@/shared/ui";
import { EditIcon } from "@/shared/lib/icons";
import { formatAmount, formatDate } from "@/shared/lib/format";
import type { Locale } from "@/shared/i18n/config";
import { Can, usePermission } from "@/features/auth";
import { useWorksite } from "../api/worksite.queries";
import { WORKSITE_STATUS_TONE } from "../model/worksite-display";
import { scheduleProgress } from "../model/schedule-progress";
import { ScheduleBar } from "./schedule-bar";
import { WorksiteDrawer, type ClientPicker } from "./worksite-drawer";

/**
 * What the worksite's settings show that belongs to other features — handed in
 * by the route, which is where features meet (they do not import each other).
 * Declared here, by the consumer; each feature satisfies it structurally.
 */
export interface WorksitePanels {
  /** The people to call at its client. */
  ClientContacts?: ComponentType<{ clientId: string }>;
  /** The accounts that work on it. */
  Members?: ComponentType<{ worksiteId: string }>;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * « Réglages du chantier » — the current worksite's own facts: its schedule,
 * address, client and budget, who works on it, and the client's contacts.
 *
 * Its planning, machines, materials and costs each have their page in the
 * worksite's menu; this one is for what one sets once and changes rarely.
 * Editing opens the same drawer as the list in Paramètres, so there is one
 * form for a worksite, not two.
 */
export function WorksitePage({
  id,
  ClientPicker,
  ClientContacts,
  Members,
}: { id: string; ClientPicker?: ClientPicker } & WorksitePanels) {
  const t = useTranslations("worksitePage");
  const tWorksites = useTranslations("worksites");
  const tStatus = useTranslations("worksiteStatus");
  const locale = useLocale() as Locale;
  const readsMoney = usePermission(Permission.BUDGET_READ, id);
  const { data: worksite, isPending, isError, error } = useWorksite(id);
  const [editing, setEditing] = useState(false);

  // While the worksite loads, the panels that need only its id — planning,
  // machines, costs — are already mounted and fetching. Waiting for the
  // worksite first would chain one more round trip before each of them.
  if (isError || (!isPending && !worksite)) {
    // Another organization's worksite answers 404 too — the same page, on
    // purpose: telling the two apart would confirm the other one exists.
    const notFound = error instanceof ApiError && error.status === 404;
    return notFound ? (
      <EmptyState
        title={t("notFoundTitle")}
        description={t("notFoundDescription")}
        action={<ButtonLink href="/settings/worksites">{t("backToList")}</ButtonLink>}
      />
    ) : (
      <Alert tone="danger">
        {t("loadError", {
          reason: error instanceof Error ? error.message : t("unknownError"),
        })}
      </Alert>
    );
  }

  return (
    <section
      className="flex flex-col gap-section"
      aria-busy={isPending || undefined}
    >
      {!worksite ? (
        <Skeleton className="h-16" />
      ) : (
        <header className="flex flex-wrap items-start justify-between gap-stack">
          <div className="min-w-0">
            <p className="font-mono text-sm text-fg-muted">{worksite.code}</p>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">
                {worksite.name}
              </h1>
              <Badge tone={WORKSITE_STATUS_TONE[worksite.status]} dot>
                {tStatus(worksite.status)}
              </Badge>
            </div>
            <p className="text-fg-muted">
              {worksite.client?.displayName ?? tWorksites("noClient")}
            </p>
          </div>
          <Can permission={Permission.WORKSITE_MANAGE}>
            <Button onClick={() => setEditing(true)}>
              <EditIcon className="size-4 shrink-0" aria-hidden />
              {t("edit")}
            </Button>
          </Can>
        </header>
      )}

      {/* Remounted per open, so the form starts from the worksite as it is now. */}
      {editing && worksite && (
        <WorksiteDrawer
          open
          worksite={worksite}
          onClose={() => setEditing(false)}
          ClientPicker={ClientPicker}
        />
      )}

      <div className="grid items-start gap-stack lg:grid-cols-3">
        <div className="flex flex-col gap-stack lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t("schedule")}</CardTitle>
            </CardHeader>
            {!worksite ? (
              <CardBody>
                <Skeleton className="h-20" />
              </CardBody>
            ) : (
              <CardBody className="flex flex-col gap-3">
                <ScheduleBar
                  progress={scheduleProgress(
                    worksite.plannedStartDate,
                    worksite.plannedEndDate,
                    today(),
                  )}
                />
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-fg-muted">{t("plannedStart")}</dt>
                    <dd>{formatDate(worksite.plannedStartDate, locale)}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-muted">{t("plannedEnd")}</dt>
                    <dd>{formatDate(worksite.plannedEndDate, locale)}</dd>
                  </div>
                </dl>
              </CardBody>
            )}
          </Card>

          {Members && (
            <Card>
              <CardHeader>
                <CardTitle>{t("members")}</CardTitle>
              </CardHeader>
              <CardBody>
                <Members worksiteId={id} />
              </CardBody>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-stack">
          <Card>
            <CardHeader>
              <CardTitle>{t("details")}</CardTitle>
            </CardHeader>
            {!worksite ? (
              <CardBody>
                <Skeleton className="h-24" />
              </CardBody>
            ) : (
              <CardBody>
                <dl className="flex flex-col gap-2 text-sm">
                  <div>
                    <dt className="text-fg-muted">{tWorksites("client")}</dt>
                    <dd>{worksite.client?.displayName ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-fg-muted">{tWorksites("address")}</dt>
                    <dd>{worksite.address ?? "—"}</dd>
                  </div>
                  {readsMoney && worksite.totalBudget !== undefined && (
                    <div>
                      <dt className="text-fg-muted">{tWorksites("budget")}</dt>
                      <dd className="tabular-nums">
                        {formatAmount(worksite.totalBudget, locale)}
                      </dd>
                    </div>
                  )}
                </dl>
              </CardBody>
            )}
          </Card>

          {ClientContacts && worksite?.clientId && (
            <Card>
              <CardHeader>
                <CardTitle>{t("contacts")}</CardTitle>
              </CardHeader>
              <CardBody>
                <ClientContacts clientId={worksite.clientId} />
              </CardBody>
            </Card>
          )}

        </div>
      </div>
    </section>
  );
}
