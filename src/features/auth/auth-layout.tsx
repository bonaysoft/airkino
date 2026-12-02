import { CircleAlert, CircleCheck, Eye, EyeOff } from 'lucide-react'
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getTmdbLanguage } from '@/i18n'
import { useSignInBackdrops } from '@/lib/identity'
import { cn } from '@/lib/utils'

const SLIDE_MS = 8000

/** The signed-out screens: a dark room with one glass panel (docs/redesign/prototypes/login.html). */
export function AuthLayout({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative min-h-dvh overflow-hidden bg-ground text-ink">
      <SignInBackdrops />
      <div className="absolute top-6 left-4 z-10 flex items-center gap-3 font-bold text-[22px] tracking-[-0.01em] [text-shadow:0_2px_20px_rgba(0,0,0,0.5)] sm:top-10 sm:left-12">
        <BrandMark className="size-[34px]" />
        Airkino
      </div>
      <main className="relative z-10 flex min-h-dvh items-center justify-center px-4 py-24">
        <div className="flex w-full max-w-[420px] flex-col gap-5 rounded-[22px] border border-[rgba(243,239,233,0.16)] bg-[rgba(18,16,15,0.38)] px-6 pt-9 pb-8 shadow-[0_40px_100px_rgba(0,0,0,0.55)] backdrop-blur-[22px] backdrop-saturate-[1.4] sm:px-9">
          <h1 className="font-bold text-[26px] tracking-[-0.01em]">{title}</h1>
          {lead ? <p className="-mt-3 text-[14px] text-ink-2 leading-relaxed">{lead}</p> : null}
          {children}
        </div>
      </main>
    </div>
  )
}

/**
 * Public TMDB stills that cross-fade every 8 seconds with a slow push-in, the current
 * title's logo bottom left and the slide dots bottom right. Still under reduced motion.
 * Only TMDB's trending art: the visitor has not signed in, so no library content.
 */
function SignInBackdrops() {
  const { t, i18n } = useTranslation()
  const slides = useSignInBackdrops(getTmdbLanguage(i18n.language)).data ?? []
  const [current, setCurrent] = useState(0)
  const [brokenLogos, setBrokenLogos] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => setCurrent((index) => (index + 1) % slides.length), SLIDE_MS)
    return () => window.clearInterval(timer)
  }, [slides.length])
  const shown = slides[current % Math.max(slides.length, 1)]
  return (
    <>
      <div aria-hidden className="absolute inset-0 overflow-hidden bg-black" data-testid="sign-in-backdrops">
        {slides.map((slide) => (
          <i
            key={slide.backdropUrl}
            data-on={slide === shown || undefined}
            className="absolute -inset-[4%] bg-center bg-cover bg-no-repeat opacity-0 transition-opacity duration-[2400ms] [animation:sign-in-drift_24s_linear_infinite_alternate] data-on:opacity-100 motion-reduce:animate-none motion-reduce:transition-none"
            style={{ backgroundImage: `url(${slide.backdropUrl})` }}
          />
        ))}
      </div>
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(70%_90%_at_72%_50%,rgba(12,11,10,0.15),rgba(12,11,10,0.55)_70%),linear-gradient(0deg,rgba(12,11,10,0.85),rgba(12,11,10,0)_45%),linear-gradient(180deg,rgba(12,11,10,0.6),rgba(12,11,10,0)_25%)]"
      />
      {shown ? (
        <>
          <div className="absolute bottom-6 left-4 z-10 flex items-center gap-2.5 text-[13px] text-[rgba(243,239,233,0.7)] [text-shadow:0_2px_12px_rgba(0,0,0,0.6)] sm:bottom-11 sm:left-12">
            <span>{t('authTrendingNow')}</span>
            {shown.logoUrl && !brokenLogos.has(shown.logoUrl) ? (
              <img
                src={shown.logoUrl}
                onError={() => setBrokenLogos((urls) => new Set(urls).add(shown.logoUrl as string))}
                alt={shown.title}
                className="h-[26px] max-w-[150px] object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]"
              />
            ) : (
              <span className="font-semibold text-ink">{shown.title}</span>
            )}
          </div>
          {slides.length > 1 ? (
            <div aria-hidden className="absolute right-4 bottom-7 z-10 flex gap-1.5 sm:right-12 sm:bottom-12">
              {slides.map((slide) => (
                <i
                  key={slide.backdropUrl}
                  className={cn('h-[3px] w-[18px] rounded-sm bg-[rgba(243,239,233,0.3)]', slide === shown && 'bg-ink')}
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </>
  )
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="7" className="fill-brand" />
      <path d="M8 9.5 20 14 8 18.5z" className="fill-brand-ink" />
    </svg>
  )
}

export function AuthForm({ children, ...props }: ComponentProps<'form'>) {
  return (
    <form noValidate className="flex flex-col gap-4" {...props}>
      {children}
    </form>
  )
}

export function AuthField({
  label,
  action,
  error,
  invalid,
  hint,
  type = 'text',
  ...input
}: { label: string; action?: ReactNode; error?: string; invalid?: boolean; hint?: string } & ComponentProps<'input'>) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const { t } = useTranslation()
  const password = type === 'password'
  const described = error || hint ? `${id}-hint` : undefined
  return (
    <div className="flex flex-col gap-[7px]">
      <span className="flex items-baseline justify-between font-semibold text-[13px] text-ink-2">
        <label htmlFor={id}>{label}</label>
        {action}
      </span>
      <div className="relative">
        <input
          id={id}
          type={password && visible ? 'text' : type}
          aria-invalid={error || invalid ? true : undefined}
          aria-describedby={described}
          className={cn(
            'h-11 w-full rounded-[11px] border border-line bg-[rgba(12,11,10,0.35)] px-3.5 font-medium text-[15px] text-ink outline-none transition-[border-color,box-shadow] focus:border-[rgba(243,239,233,0.45)] focus:shadow-[0_0_0_3px_rgba(242,237,228,0.1)]',
            password && 'pr-11',
            (error || invalid) && 'border-[#f08a7e]',
          )}
          {...input}
        />
        {password ? (
          <button
            type="button"
            onClick={() => setVisible((value) => !value)}
            aria-label={visible ? t('authHidePassword') : t('authShowPassword')}
            className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-glass hover:text-ink"
          >
            {visible ? <EyeOff className="size-[17px]" /> : <Eye className="size-[17px]" />}
          </button>
        ) : null}
      </div>
      {error || hint ? (
        <span id={described} className={cn('text-[12px]', error ? 'text-[#f08a7e]' : 'text-ink-3')}>
          {error ?? hint}
        </span>
      ) : null}
    </div>
  )
}

/** Four bars that fill as a password gets longer and more varied. */
export function PasswordMeter({ password }: { password: string }) {
  const score = passwordScore(password)
  const { t } = useTranslation()
  return (
    <div className="-mt-2 grid grid-cols-4 gap-1" title={t('authPasswordStrength')} aria-hidden="true">
      {[1, 2, 3, 4].map((step) => (
        <i key={step} className={cn('h-1 rounded-sm bg-[rgba(243,239,233,0.12)]', step <= score && 'bg-ready')} />
      ))}
    </div>
  )
}

export function passwordScore(password: string): number {
  if (!password) return 0
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((pattern) => pattern.test(password)).length
  let score = password.length >= 8 ? 1 : 0
  if (password.length >= 12) score += 1
  if (kinds >= 2) score += 1
  if (kinds >= 3 && password.length >= 10) score += 1
  return score
}

export function SubmitButton({ children, pending, ...props }: { pending?: boolean } & ComponentProps<'button'>) {
  return (
    <button
      type="submit"
      disabled={pending || props.disabled}
      className="mt-1 flex h-[46px] items-center justify-center gap-2 rounded-[11px] bg-brand font-bold text-[15px] text-brand-ink hover:brightness-105 disabled:opacity-45"
      {...props}
    >
      {children}
    </button>
  )
}

export function AuthNotice({ tone, children }: { tone: 'error' | 'ok' | 'neutral'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CircleCheck : CircleAlert
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-[11px] px-3.5 py-3 text-[14px] leading-normal',
        tone === 'error' && 'bg-[rgba(240,138,126,0.1)] text-[#f4a79e]',
        tone === 'ok' && 'bg-[rgba(143,209,158,0.1)] text-[#b4e2be]',
        tone === 'neutral' && 'bg-glass text-ink-2',
      )}
    >
      <Icon className="mt-0.5 size-[17px] flex-none" aria-hidden />
      <span>{children}</span>
    </div>
  )
}

export function AuthFoot({ children }: { children: ReactNode }) {
  return (
    <p className="text-center text-[13px] text-ink-3 leading-relaxed [&_a]:text-ink-2 [&_a:hover]:text-ink">
      {children}
    </p>
  )
}
