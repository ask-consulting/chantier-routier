/** « Niveleuse · NIV-2 »: a machine as the company tells it from another of the same kind. */
export const machineName = ({ designation, fleetNumber }: { designation: string; fleetNumber?: string | null }): string =>
  fleetNumber ? `${designation} · ${fleetNumber}` : designation;

const same = (name: string) => name.trim().toLocaleLowerCase();

/**
 * The labels of a picker: a name alone, unless another of the list reads the
 * same — then with what is known to tell the two apart, if anything is.
 */
export function pickerLabels<T>(items: readonly T[], nameOf: (item: T) => string, detailOf: (item: T) => string | null | undefined): string[] {
  const times = new Map<string, number>();
  for (const item of items) {
    const key = same(nameOf(item));
    times.set(key, (times.get(key) ?? 0) + 1);
  }
  return items.map((item) => {
    const name = nameOf(item);
    const detail = times.get(same(name))! > 1 ? detailOf(item) : null;
    return detail ? `${name} · ${detail}` : name;
  });
}

export const supplierDetail = ({ taxId, phone }: { taxId: string | null; phone: string | null }): string | null => taxId ?? phone;
