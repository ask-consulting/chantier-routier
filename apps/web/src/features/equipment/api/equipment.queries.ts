'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useListPages } from '@/shared/api/list-pages';
import { agrees, readsAs, useCreation } from '@/shared/api/create-again';
import { useSendOnce } from '@/shared/api/send-once';
import { isStaleEdit } from '@/shared/api/stale-edit';
import type { ICreateEquipment, IEquipment, IUpdateEquipment, IUpdateEquipmentAssignment } from '@chantia/shared';
import {
  createAssignment,
  createEquipment,
  deleteAssignment,
  deleteEquipment,
  fetchAssignments,
  fetchEquipment,
  fetchEquipmentCatalog,
  fetchEquipmentList,
  updateAssignment,
  updateEquipment,
  type AssignmentListParams,
  type EquipmentListParams,
} from './equipment.api';
import { equipmentKeys } from './equipment.keys';

/**
 * The React-facing side of the equipment endpoints; every write owns its
 * invalidation.
 *
 * An assignment's write also invalidates `['worksites']`: it changes the
 * worksite's cost. The literal rather than `worksiteKeys` — a feature does not
 * reach into another's private files.
 */

const WORKSITES_KEY = ['worksites'] as const;

export function useEquipmentList(params?: EquipmentListParams) {
  return useListPages(equipmentKeys.list(params), (page) => fetchEquipmentList({ ...params, page }));
}

/** A machine that reads the same: its designation, and each of its numbers that was given. */
async function findEquipment(sent: ICreateEquipment): Promise<IEquipment | undefined> {
  const { items } = await fetchEquipmentList({ search: sent.designation, limit: 100 });
  return items.find(
    (machine) =>
      readsAs(sent.designation, machine.designation) &&
      agrees(sent.fleetNumber, machine.fleetNumber) &&
      agrees(sent.registrationNumber, machine.registrationNumber) &&
      agrees(sent.serialNumber, machine.serialNumber),
  );
}

export function useCreateEquipment() {
  const queryClient = useQueryClient();
  const readAgain = () => queryClient.invalidateQueries({ queryKey: equipmentKeys.all });
  return useCreation<ICreateEquipment, IEquipment>({ create: createEquipment, find: findEquipment, onSuccess: readAgain, readAgain });
}

export function useUpdateEquipment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: IUpdateEquipment }) => updateEquipment(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: equipmentKeys.all }),
    // Refused as out of date: the list is fetched again, so reopening shows
    // the latest version.
    onError: (error) => {
      if (isStaleEdit(error)) {
        void queryClient.invalidateQueries({ queryKey: equipmentKeys.all });
      }
    },
  });
}

export function useDeleteEquipment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteEquipment,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: equipmentKeys.all }),
  });
}

/** Fetched once per session: it changes only with a deployment. */
export function useEquipmentCatalog() {
  return useQuery({
    queryKey: equipmentKeys.catalog(),
    queryFn: fetchEquipmentCatalog,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useAssignments(params: AssignmentListParams) {
  return useQuery({
    queryKey: equipmentKeys.assignmentList(params),
    queryFn: () => fetchAssignments(params),
    // From one page to the next of the same planning, the last one stays until
    // the new one comes — never another machine's or another worksite's.
    placeholderData: (previous, previousQuery) => {
      const before = previousQuery?.queryKey[2] as AssignmentListParams | undefined;
      return before?.equipmentId === params.equipmentId && before?.worksiteId === params.worksiteId ? previous : undefined;
    },
  });
}

/** One machine, for its page. */
export function useEquipment(id: string) {
  return useQuery({ queryKey: equipmentKeys.detail(id), queryFn: () => fetchEquipment(id) });
}

function useAssignmentInvalidation() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: equipmentKeys.assignments() }),
      queryClient.invalidateQueries({ queryKey: WORKSITES_KEY }),
    ]);
}

export function useCreateAssignment() {
  const invalidate = useAssignmentInvalidation();
  return useSendOnce({ mutationFn: createAssignment, onSuccess: invalidate });
}

export function useUpdateAssignment() {
  const invalidate = useAssignmentInvalidation();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: IUpdateEquipmentAssignment }) =>
      updateAssignment(id, data),
    onSuccess: invalidate,
  });
}

export function useDeleteAssignment() {
  const invalidate = useAssignmentInvalidation();
  return useMutation({ mutationFn: deleteAssignment, onSuccess: invalidate });
}
