import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Variant = 'primary' | 'ghost' | 'danger' | 'outline'
type Size = 'md' | 'sm' | 'icon'

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-[var(--primary)] text-[var(--primary-foreground)] hover:brightness-110 active:scale-[0.97]',
  ghost: 'btn-tint text-[var(--foreground)]',
  danger:
    'bg-[var(--destructive)] text-[var(--destructive-foreground)] hover:brightness-110 active:scale-[0.97]',
  outline:
    'border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--muted)] active:scale-[0.97]'
}

const SIZES: Record<Size, string> = {
  md: 'h-8 px-3 text-[12px]',
  sm: 'h-7 px-2.5 text-[12px]',
  icon: 'h-8 w-8'
}

export default function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: Size
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-md)] font-medium transition disabled:cursor-default disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}
