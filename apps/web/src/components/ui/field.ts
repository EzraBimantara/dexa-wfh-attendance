export type Field<T> = {
  id: string; label: string; value: T; onChange: (value: T) => void
  onBlur?: () => void; hint?: string; error?: string; disabled?: boolean
  required?: boolean; loading?: boolean
}

export function fieldDescription(id: string, hint?: string, error?: string): string | undefined {
  return [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
}

export const controlClass = 'min-h-control w-full min-w-0 rounded-input border border-input bg-surface px-3 py-2 text-body placeholder:text-muted hover:border-secondary aria-[invalid=true]:border-error aria-[invalid=true]:hover:border-error disabled:cursor-not-allowed disabled:bg-disabled disabled:text-secondary'
