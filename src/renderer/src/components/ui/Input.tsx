import type { InputHTMLAttributes, ReactNode } from 'react'

export default function Input({
  label,
  hint,
  className = '',
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label className="text-[12px] font-medium text-[var(--muted-foreground)]">{label}</label>
      )}
      <input className={`input-base ${className}`} {...rest} />
      {hint && <p className="text-[11px] text-[var(--muted-foreground)]">{hint}</p>}
    </div>
  )
}
