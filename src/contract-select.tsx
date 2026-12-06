import type { ReactNode } from 'react'

export interface ContractSelectOption {
  value: string
  label: string
}

/** One dropdown in the review. The review wraps the control in the `<label>` that names it. */
export interface ContractSelectProps {
  value: string
  options: readonly ContractSelectOption[]
  onChange: (value: string) => void
}

/** Draws a dropdown with the host's own select component. */
export type ContractSelectRenderer = (props: ContractSelectProps) => ReactNode

/** The review's own dropdown, for a host without a select component of its own. */
export const nativeSelect: ContractSelectRenderer = ({ value, options, onChange }) => (
  <select value={value} onChange={(event) => onChange(event.target.value)}>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
)
