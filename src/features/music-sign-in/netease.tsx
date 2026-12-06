import type { ConnectorAuthChallenge } from '@shared/types/acquisition'
import type { ConnectorLoginAttempt } from '@shared/types/subscriptions'
import { useMutation, useQuery } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

/** One step of a NetEase sign-in: the attempt, and whether it signed something in. */
export interface MusicSignInStep {
  attempt: ConnectorLoginAttempt
  done: boolean
}

/**
 * Where a NetEase sign-in goes: a member's own connector (Settings › Imports) or the instance's
 * music source (Admin › Indexers › Music sources). The steps are the same.
 */
export interface MusicSignInApi {
  /** Tells the polls of two sign-ins apart. */
  key: string
  start(method: 'qr' | 'sms', input?: Record<string, string>): Promise<MusicSignInStep>
  get(attemptId: string): Promise<MusicSignInStep>
  submit(attemptId: string, input: Record<string, string>): Promise<MusicSignInStep>
}

/** Signs a NetEase account in with a QR code or a text message, with NetEase's extra verification. */
export function NeteaseSignIn({
  api,
  active,
  onConnected,
}: {
  api: MusicSignInApi
  /** Polls only while the dialog showing it is open. */
  active: boolean
  onConnected: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [loginMethod, setLoginMethod] = useState<'qr' | 'sms'>('qr')
  const [attemptId, setAttemptId] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<ConnectorAuthChallenge | null>(null)
  const [countryCode, setCountryCode] = useState('86')
  const [phone, setPhone] = useState('')
  const [smsCode, setSmsCode] = useState('')
  const [smsSent, setSmsSent] = useState(false)
  const finishLogin = useCallback(async () => {
    setAttemptId(null)
    setChallenge(null)
    setSmsCode('')
    setSmsSent(false)
    await onConnected()
  }, [onConnected])
  const begin = useMutation({
    mutationFn: () => api.start('qr'),
    onSuccess: applyPendingLogin,
    onError: (error) => toast.error(error instanceof Error ? error.message : t('neteaseLoginFailed')),
  })
  const sendSms = useMutation({
    mutationFn: () => api.start('sms', { countryCode: countryCode.trim(), phone: phone.trim() }),
    onSuccess: (result) => {
      applyPendingLogin(result)
      setSmsSent(true)
      toast.success(t('smsCodeSent'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('smsCodeSendFailed')),
  })
  const smsLogin = useMutation({
    mutationFn: () => {
      if (!attemptId) throw new Error('The sign-in attempt is missing.')
      return api.submit(attemptId, { code: smsCode.trim() })
    },
    onSuccess: async (result) => {
      if (!result.done) {
        applyPendingLogin(result)
        return
      }
      await finishLogin()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('neteaseLoginFailed')),
  })
  const login = useQuery({
    queryKey: ['music-sign-in', api.key, attemptId],
    queryFn: () => api.get(attemptId as string),
    enabled: Boolean(active && attemptId && challenge?.type === 'qr'),
    refetchInterval: (query) => (query.state.data?.attempt.status === 'pending' ? 2000 : false),
  })

  useEffect(() => {
    if (!attemptId || !login.data) return
    setChallenge(login.data.attempt.challenge)
  }, [attemptId, login.data])

  useEffect(() => {
    if (!attemptId || !login.data?.done) return
    void finishLogin()
  }, [attemptId, login.data?.done, finishLogin])

  const canSendSms = /^\d{1,4}$/.test(countryCode.trim()) && /^\d{5,20}$/.test(phone.trim())
  const canLoginWithSms = canSendSms && /^\d{4,8}$/.test(smsCode.trim())
  const currentChallenge = login.data ? login.data.attempt.challenge : challenge
  const qrUrl = currentChallenge?.type === 'qr' ? currentChallenge.url : null
  const loginStatus = login.data?.attempt.status ?? (attemptId ? 'pending' : null)
  const verificationPending = loginMethod === 'sms' && currentChallenge?.type === 'qr' && loginStatus === 'pending'
  const qrVerificationPending = currentChallenge?.type === 'qr' && currentChallenge.purpose === 'verification'

  function applyPendingLogin(result: MusicSignInStep) {
    setAttemptId(result.attempt.id)
    setChallenge(result.attempt.challenge)
  }

  function changeLoginMethod(values: string[]) {
    const method = values[0]
    if (method !== 'qr' && method !== 'sms') return
    setLoginMethod(method)
    setAttemptId(null)
    setChallenge(null)
  }

  function changeSmsRecipient(nextCountryCode: string, nextPhone: string) {
    setCountryCode(nextCountryCode)
    setPhone(nextPhone)
    setSmsCode('')
    setSmsSent(false)
    setAttemptId(null)
    setChallenge(null)
  }

  return (
    <div className="flex flex-col gap-5 py-2">
      <ToggleGroup
        className="grid w-full grid-cols-2"
        variant="outline"
        spacing={0}
        value={[loginMethod]}
        onValueChange={changeLoginMethod}
      >
        <ToggleGroupItem className="w-full" value="qr">
          {t('qrCodeLogin')}
        </ToggleGroupItem>
        <ToggleGroupItem className="w-full" value="sms">
          {t('smsCodeLogin')}
        </ToggleGroupItem>
      </ToggleGroup>

      {loginMethod === 'qr' ? (
        <div className="flex flex-col items-center gap-4 text-center">
          <p className="text-muted-foreground text-sm">
            {qrVerificationPending ? t('neteaseVerificationTitle') : t('neteaseQrDescription')}
          </p>
          {qrUrl ? (
            <div data-theme="dark" className="rounded-xl bg-ink p-4">
              <QRCodeSVG value={qrUrl} size={196} />
            </div>
          ) : (
            <Button type="button" onClick={() => begin.mutate()} disabled={begin.isPending}>
              {begin.isPending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
              {t('startQrLogin')}
            </Button>
          )}
          {qrVerificationPending ? (
            <p className="text-muted-foreground text-sm">{t('neteaseVerificationDescription')}</p>
          ) : null}
          {currentChallenge?.type === 'qr' && currentChallenge.progress === 'waiting_scan' ? (
            <p className="text-muted-foreground text-sm">{t('waitingForScan')}</p>
          ) : null}
          {currentChallenge?.type === 'qr' && currentChallenge.progress === 'waiting_confirmation' ? (
            <p className="text-muted-foreground text-sm">{t('waitingForConfirmation')}</p>
          ) : null}
          {loginStatus === 'expired' ? (
            <div className="flex flex-col items-center gap-2">
              <p className="text-destructive text-sm">{t('qrCodeExpired')}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setAttemptId(null)
                  setChallenge(null)
                  begin.mutate()
                }}
                disabled={begin.isPending}
              >
                {t('tryAgain')}
              </Button>
            </div>
          ) : null}
          {login.isError ? (
            <p className="text-destructive text-sm">
              {login.error instanceof Error ? login.error.message : t('neteaseLoginFailed')}
            </p>
          ) : null}
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            smsLogin.mutate()
          }}
        >
          <FieldGroup>
            <div className="grid grid-cols-[7rem_1fr] gap-3">
              <Field>
                <FieldLabel htmlFor={`${api.key}-country-code`}>{t('countryCode')}</FieldLabel>
                <Input
                  id={`${api.key}-country-code`}
                  inputMode="numeric"
                  autoComplete="tel-country-code"
                  value={countryCode}
                  onChange={(event) => changeSmsRecipient(event.target.value, phone)}
                  placeholder="86"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${api.key}-phone`}>{t('phoneNumber')}</FieldLabel>
                <Input
                  id={`${api.key}-phone`}
                  inputMode="tel"
                  autoComplete="tel-national"
                  value={phone}
                  onChange={(event) => changeSmsRecipient(countryCode, event.target.value)}
                  placeholder={t('phoneNumberPlaceholder')}
                  required
                />
              </Field>
            </div>
            <FieldDescription>{t('neteaseSmsDescription')}</FieldDescription>
            {qrUrl && attemptId ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border p-4 text-center">
                <p className="font-medium text-sm">{t('neteaseVerificationTitle')}</p>
                <div data-theme="dark" className="rounded-xl bg-ink p-3">
                  <QRCodeSVG value={qrUrl} size={176} />
                </div>
                <p className="text-muted-foreground text-sm">{t('neteaseVerificationDescription')}</p>
                {currentChallenge?.type === 'qr' && currentChallenge.progress === 'waiting_scan' ? (
                  <p className="text-muted-foreground text-sm">{t('waitingForScan')}</p>
                ) : null}
                {currentChallenge?.type === 'qr' && currentChallenge.progress === 'waiting_confirmation' ? (
                  <p className="text-muted-foreground text-sm">{t('waitingForConfirmation')}</p>
                ) : null}
                {loginStatus === 'connected' ? (
                  <p className="text-muted-foreground text-sm">{t('verificationComplete')}</p>
                ) : null}
                {loginStatus === 'expired' ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setAttemptId(null)
                      setChallenge(null)
                    }}
                  >
                    {t('tryAgain')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => sendSms.mutate()}
              disabled={!canSendSms || sendSms.isPending || smsLogin.isPending}
            >
              {sendSms.isPending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
              {smsSent ? t('resendSmsCode') : t('sendSmsCode')}
            </Button>
            {smsSent ? (
              <Field>
                <FieldLabel htmlFor={`${api.key}-sms-code`}>{t('smsCode')}</FieldLabel>
                <Input
                  id={`${api.key}-sms-code`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={8}
                  value={smsCode}
                  onChange={(event) => setSmsCode(event.target.value)}
                  placeholder={t('smsCodePlaceholder')}
                  required
                  autoFocus
                />
              </Field>
            ) : null}
            <DialogFooter>
              <Button
                type="submit"
                disabled={!smsSent || !canLoginWithSms || verificationPending || smsLogin.isPending}
              >
                {smsLogin.isPending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
                {t('connect')}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      )}
    </div>
  )
}
