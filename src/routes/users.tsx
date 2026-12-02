import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, Plus, RefreshCw } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, ToolbarSpacer } from '@/components/app-shell/page-header'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'

const usersQueryKey = ['admin-users'] as const
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface Member {
  id: string
  name: string
  email: string
  role: 'admin' | 'user'
  mustChangePassword: boolean
}

async function listMembers(): Promise<Member[]> {
  const { data, error } = await authClient.admin.listUsers({ query: { limit: 200, sortBy: 'createdAt' } })
  if (error) throw new Error(error.message ?? 'Failed to list users.')
  return data.users.map((user) => {
    const extra = user as typeof user & { mustChangePassword?: boolean }
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role === 'admin' ? 'admin' : 'user',
      mustChangePassword: Boolean(extra.mustChangePassword),
    }
  })
}

/** An initial password an administrator reads out: four groups of four easy letters. */
export function generateInitialPassword(): string {
  const letters = 'abcdefghijkmnpqrstuvwxyz'
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const chars = [...bytes].map((byte) => letters[byte % letters.length])
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4).join('')).join('-')
}

export function UsersPage() {
  const { t } = useTranslation()
  const users = useQuery({ queryKey: usersQueryKey, queryFn: listMembers })
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState<Member | null>(null)

  return (
    <>
      <PageHeader
        title={t('navAdminUsers')}
        meta={users.data ? <PageHeaderCount>{users.data.length}</PageHeaderCount> : null}
        toolbar={
          <>
            <ToolbarSpacer />
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" />
              {t('usersAddMember')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        <ul className="overflow-hidden rounded-[14px] bg-glass" aria-label={t('navAdminUsers')}>
          {(users.data ?? []).map((member) => (
            <li
              key={member.id}
              className="flex items-center gap-4 border-line border-t px-[18px] py-4 first:border-t-0"
            >
              <span className="grid size-10 flex-none place-items-center rounded-full bg-glass-hover font-bold text-[15px]">
                {member.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <b className="block truncate font-semibold text-[15px]">
                  {member.name}
                  {member.role === 'admin' ? (
                    <span className="ml-2 rounded-md bg-glass-hover px-2 py-0.5 font-semibold text-[12px] text-ink-2">
                      {t('administrator')}
                    </span>
                  ) : null}
                </b>
                <small className="mt-0.5 block truncate text-[13px] text-ink-3">
                  {member.email}
                  {member.mustChangePassword ? ` · ${t('usersWaitingFirstSignIn')}` : ''}
                </small>
              </div>
              {member.role === 'admin' ? null : (
                <Button type="button" variant="secondary" size="sm" onClick={() => setResetting(member)}>
                  <KeyRound data-icon="inline-start" />
                  {t('usersResetPassword')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </main>
      <AddMemberDialog open={adding} onOpenChange={setAdding} />
      <ResetPasswordDialog member={resetting} onClose={() => setResetting(null)} />
    </>
  )
}

function InitialPasswordField({
  value,
  onChange,
  error,
}: {
  value: string
  onChange: (value: string) => void
  error?: string
}) {
  const { t } = useTranslation()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor="initial-password">{t('usersInitialPassword')}</FieldLabel>
      <div className="flex gap-2">
        <Input
          id="initial-password"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          className="font-mono"
          autoComplete="off"
        />
        <Button type="button" variant="secondary" onClick={() => onChange(generateInitialPassword())}>
          <RefreshCw data-icon="inline-start" />
          {t('usersAnotherPassword')}
        </Button>
      </div>
      {error ? <FieldError>{error}</FieldError> : <FieldDescription>{t('usersInitialPasswordHint')}</FieldDescription>}
    </Field>
  )
}

function CredentialsSummary({ email, password }: { email: string; password: string }) {
  const { t } = useTranslation()
  async function copy() {
    await navigator.clipboard.writeText(`${email}\n${password}`)
    toast.success(t('copied'))
  }
  return (
    <div className="flex items-center gap-3 rounded-[10px] bg-glass px-4 py-3">
      <dl className="min-w-0 flex-1 text-[14px]">
        <dt className="sr-only">{t('authEmail')}</dt>
        <dd className="truncate">{email}</dd>
        <dt className="sr-only">{t('usersInitialPassword')}</dt>
        <dd className="font-mono text-ink-2">{password}</dd>
      </dl>
      <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
        <Copy data-icon="inline-start" />
        {t('copy')}
      </Button>
    </div>
  )
}

export function AddMemberDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => ({ name: '', email: '', password: generateInitialPassword() }))
  const [errors, setErrors] = useState<Partial<Record<'name' | 'email' | 'password' | 'form', string>>>({})
  const [added, setAdded] = useState<{ name: string; email: string; password: string } | null>(null)

  const create = useMutation({
    mutationFn: async (account: typeof form) => {
      const { error } = await authClient.admin.createUser({
        name: account.name.trim(),
        email: account.email.trim().toLowerCase(),
        password: account.password,
        role: 'user',
      })
      if (error) throw Object.assign(new Error(error.message ?? 'Failed to add the member.'), { code: error.code })
    },
    onSuccess: async (_, account) => {
      setAdded({ name: account.name.trim(), email: account.email.trim().toLowerCase(), password: account.password })
      await queryClient.invalidateQueries({ queryKey: usersQueryKey })
    },
    onError: (error: Error & { code?: string }) => {
      if (error.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') setErrors({ email: t('usersEmailTaken') })
      else setErrors({ form: t('authSomethingWrong') })
    },
  })

  function close(next: boolean) {
    onOpenChange(next)
    if (!next) {
      setForm({ name: '', email: '', password: generateInitialPassword() })
      setErrors({})
      setAdded(null)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const found = {
      ...(form.name.trim() ? {} : { name: t('authNameRequired') }),
      ...(EMAIL_PATTERN.test(form.email.trim()) ? {} : { email: t('authEmailInvalid') }),
      ...(form.password.length >= 8 ? {} : { password: t('authPasswordTooShort') }),
    }
    setErrors(found)
    if (!Object.keys(found).length) create.mutate(form)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        {added ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('usersAddedTitle', { name: added.name })}</DialogTitle>
              <DialogDescription>{t('usersAddedLead')}</DialogDescription>
            </DialogHeader>
            <CredentialsSummary email={added.email} password={added.password} />
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>
                {t('done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{t('usersAddMember')}</DialogTitle>
              <DialogDescription>{t('usersAddMemberLead')}</DialogDescription>
            </DialogHeader>
            <Field data-invalid={errors.name ? true : undefined}>
              <FieldLabel htmlFor="member-name">{t('authName')}</FieldLabel>
              <Input
                id="member-name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                aria-invalid={errors.name ? true : undefined}
                autoComplete="off"
              />
              {errors.name ? <FieldError>{errors.name}</FieldError> : null}
            </Field>
            <Field data-invalid={errors.email ? true : undefined}>
              <FieldLabel htmlFor="member-email">{t('authEmail')}</FieldLabel>
              <Input
                id="member-email"
                type="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
                aria-invalid={errors.email ? true : undefined}
                autoComplete="off"
              />
              {errors.email ? <FieldError>{errors.email}</FieldError> : null}
            </Field>
            <InitialPasswordField
              value={form.password}
              onChange={(password) => setForm({ ...form, password })}
              error={errors.password}
            />
            {errors.form ? (
              <p role="alert" className="text-[#f08a7e] text-sm">
                {errors.form}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => close(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {t('usersAdd')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ResetPasswordDialog({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [password, setPassword] = useState(generateInitialPassword)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState(false)

  const reset = useMutation({
    mutationFn: async () => {
      const { error: failure } = await authClient.admin.setUserPassword({
        userId: (member as Member).id,
        newPassword: password,
      })
      if (failure) throw new Error(failure.message ?? 'Failed to reset the password.')
    },
    onSuccess: async () => {
      setDone(true)
      await queryClient.invalidateQueries({ queryKey: usersQueryKey })
    },
    onError: () => setError(t('authSomethingWrong')),
  })

  function close() {
    onClose()
    setPassword(generateInitialPassword())
    setError(undefined)
    setDone(false)
  }

  return (
    <Dialog open={member !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('usersResetPasswordTitle', { name: member?.name ?? '' })}</DialogTitle>
          <DialogDescription>{done ? t('usersAddedLead') : t('usersResetPasswordLead')}</DialogDescription>
        </DialogHeader>
        {done && member ? (
          <>
            <CredentialsSummary email={member.email} password={password} />
            <DialogFooter>
              <Button type="button" onClick={close}>
                {t('done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (password.length < 8) return setError(t('authPasswordTooShort'))
              reset.mutate()
            }}
          >
            <InitialPasswordField value={password} onChange={setPassword} error={error} />
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={reset.isPending}>
                {t('usersResetPassword')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
