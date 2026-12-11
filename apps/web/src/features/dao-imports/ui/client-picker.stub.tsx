import type { ClientPickerProps } from './dao-validate';

/** The clients feature's picker, as the route hands it in: a plain select of one client. */
export function StubClientPicker({ label, value, onChange, error }: ClientPickerProps) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Aucun</option>
        <option value="c-1">Ministère de l’Équipement</option>
      </select>
      {error && <span>{error}</span>}
    </label>
  );
}
