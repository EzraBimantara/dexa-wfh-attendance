import type { FieldErrors, Resolver } from 'react-hook-form'
import type { LoginInput } from '../../types'
import { loginSchema } from '../../api/auth-schema'

export const loginResolver: Resolver<LoginInput> = values => {
  const result = loginSchema.safeParse(values)
  if (result.success) return { values: result.data, errors: {} }
  const errors: FieldErrors<LoginInput> = {}
  for (const issue of result.error.issues) {
    const key = issue.path[0]
    if ((key === 'email' || key === 'password') && !errors[key]) errors[key] = { type: 'validate', message: issue.message }
  }
  return { values: {}, errors }
}
