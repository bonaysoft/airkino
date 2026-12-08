import type {
  StorageCredentialsInput,
  StorageDirectoryKey,
  StorageHealth,
  StorageKind,
  StorageSummary,
} from '@shared/types/storage'
import { Check, Eye, EyeOff, FolderSearch, LoaderCircle, PlugZap } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminGlyph, GlyphTile, STORAGE_GLYPHS } from '@/components/admin/admin-glyphs'
import { adminButtonClass, adminButtonLightClass, DotLabel } from '@/components/admin/admin-ui'
import { FolderBrowser } from '@/components/admin/folder-browser'
import { authorizeGoogleDrive } from '@/components/admin/google-drive-authorization'
import { AuthorizationCancelled } from '@/components/admin/oauth-popup'
import { authorizeOneDrive } from '@/components/admin/onedrive-authorization'
import {
  buildStorageDirectoriesPatch,
  createStorageDirectoriesForm,
  StorageDirectoriesFields,
  type StorageDirectoriesForm,
  validateStorageDirectoriesForm,
} from '@/components/admin/storage-directories-fields'
import { type CapacityUnit, capacityBytesToInput, parseCapacityInput } from '@/components/admin/storage-presets'
import { authorizeZpan } from '@/components/admin/zpan-authorization'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { checkStorageHealth, deleteStorage, getStorage, updateStorage } from '@/lib/api'

interface EditStorageFormState {
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string
  directories: StorageDirectoriesForm
  capacityLimit: string
  capacityUnit: CapacityUnit
  accessKeyId: string
  secretAccessKey: string
  zpanAuthorization: string
  clientId: string
  clientSecret: string
  refreshToken: string
  tenantId: string
  forcePathStyle: boolean
  isDefault: boolean
  isEnabled: boolean
}

function fromSummary(item: StorageSummary): EditStorageFormState {
  const capacity = capacityBytesToInput(item.capacityBytes)
  return {
    name: item.name,
    kind: item.kind,
    endpoint: item.endpoint,
    bucket: item.bucket,
    region: item.region,
    prefix: item.prefix ?? '',
    directories: createStorageDirectoriesForm(item.directories),
    capacityLimit: capacity.value,
    capacityUnit: capacity.unit,
    accessKeyId: '',
    secretAccessKey: '',
    zpanAuthorization: '',
    clientId: '',
    clientSecret: '',
    refreshToken: '',
    tenantId: '',
    forcePathStyle: item.forcePathStyle,
    isDefault: item.isDefault,
    isEnabled: item.isEnabled,
  }
}

function buildCredentialsPatch(form: EditStorageFormState): Partial<StorageCredentialsInput> | undefined {
  const patch: Partial<StorageCredentialsInput> = {}
  if (form.kind === 's3') {
    if (form.accessKeyId.trim()) patch.accessKeyId = form.accessKeyId.trim()
    if (form.secretAccessKey.trim()) patch.secretAccessKey = form.secretAccessKey.trim()
  } else if (form.kind === 'zpan') {
    if (form.zpanAuthorization) patch.authorization = form.zpanAuthorization
  } else if (form.kind === 'google_drive') {
    if (form.clientId.trim()) patch.clientId = form.clientId.trim()
    if (form.clientSecret.trim()) patch.clientSecret = form.clientSecret.trim()
    if (form.refreshToken.trim()) patch.refreshToken = form.refreshToken.trim()
  } else {
    if (form.clientId.trim()) patch.clientId = form.clientId.trim()
    if (form.clientSecret.trim()) patch.clientSecret = form.clientSecret.trim()
    if (form.refreshToken.trim()) patch.refreshToken = form.refreshToken.trim()
    if (form.tenantId.trim()) patch.tenantId = form.tenantId.trim()
  }
  return Object.keys(patch).length > 0 ? patch : undefined
}

function storageKindLabel(kind: StorageKind, t: (key: string) => string): string {
  if (kind === 's3') return t('storageKindS3')
  if (kind === 'zpan') return t('storageKindZpan')
  if (kind === 'google_drive') return t('storageKindGoogleDrive')
  return t('storageKindOneDrive')
}

export function EditStorageSheet({
  storage,
  open,
  onOpenChange,
  onUpdated,
  onDeleted,
  onHealthChecked,
}: {
  storage: StorageSummary | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpdated: (item: StorageSummary) => void
  onDeleted: (storageId: string) => void
  onHealthChecked: (storageId: string, health: StorageHealth) => void
}) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [etag, setEtag] = useState<string | null>(null)
  const [current, setCurrent] = useState<StorageSummary | null>(storage)
  const [form, setForm] = useState<EditStorageFormState | null>(() => (storage ? fromSummary(storage) : null))
  const [showSecret, setShowSecret] = useState(false)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [capacityError, setCapacityError] = useState<string | null>(null)
  const [dirErrors, setDirErrors] = useState<Partial<Record<StorageDirectoryKey, string>>>({})
  const [dirConflictError, setDirConflictError] = useState<string | null>(null)
  const [oauthPending, setOauthPending] = useState(false)
  const [oauthAccount, setOauthAccount] = useState<string | null>(null)
  const [oauthError, setOauthError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !storage) return
    let active = true
    setCurrent(storage)
    setForm(fromSummary(storage))
    setLoading(true)
    setShowSecret(false)
    setBrowseOpen(false)
    setCapacityError(null)
    setDirErrors({})
    setDirConflictError(null)
    setOauthPending(false)
    setOauthAccount(null)
    setOauthError(null)
    setSubmitError(null)

    getStorage(storage.id)
      .then(({ item, etag: nextEtag }) => {
        if (!active) return
        setCurrent(item)
        setEtag(nextEtag)
        setForm(fromSummary(item))
      })
      .catch((error) => {
        if (!active) return
        toast.error(error instanceof Error ? error.message : t('storagesLoadFailed'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [open, storage, t])

  function updateForm(patch: Partial<EditStorageFormState>) {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev))
    setSubmitError(null)
  }

  async function handleCheckHealth() {
    if (!current) return
    setChecking(true)
    try {
      const health = await checkStorageHealth(current.id)
      setCurrent((prev) =>
        prev
          ? {
              ...prev,
              healthStatus: health.status,
              healthMessage: health.message,
              healthCheckedAt: health.checkedAt,
            }
          : prev,
      )
      onHealthChecked(current.id, health)
      toast.success(t('storageHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageHealthCheckFailed'))
    } finally {
      setChecking(false)
    }
  }

  async function handleZpanReauthorize() {
    if (!form) return
    setOauthError(null)
    setOauthPending(true)
    try {
      const result = await authorizeZpan(form.endpoint.trim())
      updateForm({ zpanAuthorization: result.authorization })
    } catch (error) {
      if (!(error instanceof AuthorizationCancelled)) {
        setOauthError(error instanceof Error ? error.message : t('storageHealthCheckFailed'))
      }
    } finally {
      setOauthPending(false)
    }
  }

  async function handleOAuthReauthorize() {
    if (!form) return
    if (!form.clientId.trim() || (form.kind === 'google_drive' && !form.clientSecret.trim())) {
      setOauthError(t('storageEditOAuthNeedsClient'))
      return
    }
    setOauthError(null)
    setOauthPending(true)
    try {
      const granted =
        form.kind === 'google_drive'
          ? await authorizeGoogleDrive({ clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim() })
          : await authorizeOneDrive({
              clientId: form.clientId.trim(),
              ...(form.clientSecret.trim() ? { clientSecret: form.clientSecret.trim() } : {}),
              ...(form.tenantId.trim() ? { tenantId: form.tenantId.trim() } : {}),
            })
      setOauthAccount(granted.account)
      updateForm({ refreshToken: granted.refreshToken })
    } catch (error) {
      if (!(error instanceof AuthorizationCancelled)) {
        setOauthError(error instanceof Error ? error.message : t('storageHealthCheckFailed'))
      }
    } finally {
      setOauthPending(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!current || !etag || !form) return

    let capacityBytes: number | null | undefined
    if (form.kind === 's3') {
      const parsed = parseCapacityInput(form.capacityLimit, form.capacityUnit)
      if (!parsed.valid) {
        setCapacityError(t('storageCapacityLimitInvalid'))
        return
      }
      capacityBytes = parsed.bytes
    }
    setCapacityError(null)

    const dirCheck = validateStorageDirectoriesForm(form.directories, t)
    setDirErrors(dirCheck.fieldErrors)
    setDirConflictError(dirCheck.conflictError)
    if (Object.keys(dirCheck.fieldErrors).length > 0 || dirCheck.conflictError) return

    setSaving(true)
    setSubmitError(null)
    try {
      const credentials = buildCredentialsPatch(form)
      const { item, etag: nextEtag } = await updateStorage(current.id, etag, {
        name: form.name.trim(),
        ...(form.endpoint.trim() ? { endpoint: form.endpoint.trim() } : {}),
        ...(form.bucket.trim() ? { bucket: form.bucket.trim() } : {}),
        ...(form.kind === 's3' ? { region: form.region.trim() || 'auto' } : {}),
        ...(form.kind !== 'google_drive' ? { prefix: form.prefix.trim() || null } : {}),
        directories: buildStorageDirectoriesPatch(form.directories),
        ...(form.kind === 's3' ? { capacityBytes } : {}),
        ...(form.kind === 's3' ? { forcePathStyle: form.forcePathStyle } : {}),
        isDefault: form.isDefault,
        isEnabled: form.isEnabled,
        ...(credentials ? { credentials } : {}),
      })
      setEtag(nextEtag)
      setCurrent(item)
      onUpdated(item)
      onOpenChange(false)
      toast.success(t('storageUpdated'))
    } catch (error) {
      const message = error instanceof Error ? error.message : t('storageUpdateFailed')
      setSubmitError(message)
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!current) return
    try {
      await deleteStorage(current.id, etag ?? undefined)
      onDeleted(current.id)
      onOpenChange(false)
      toast.success(t('storageDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageDeleteFailed'))
    }
  }

  const credentialsPatch = form ? buildCredentialsPatch(form) : undefined

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="shrink-0 gap-3 border-line border-b px-6 pt-5 pb-4">
          <div className="flex items-start justify-between gap-3 pr-8">
            <div className="flex min-w-0 items-center gap-3">
              {current ? <GlyphTile name={STORAGE_GLYPHS[current.kind]} /> : null}
              <div className="min-w-0">
                <SheetTitle className="truncate font-semibold text-[18px] text-ink tracking-[-0.02em]">
                  {current ? current.name : t('editStorage')}
                </SheetTitle>
                <SheetDescription className="mt-0.5 truncate text-[13px] text-ink-3">
                  {current
                    ? `${storageKindLabel(current.kind, t)} · ${t('editStorageDescription')}`
                    : t('editStorageDescription')}
                </SheetDescription>
              </div>
            </div>
          </div>
          {current ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-glass px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                {checking ? (
                  <DotLabel tone="off">{t('storageChecking')}</DotLabel>
                ) : current.healthStatus === 'online' ? (
                  <DotLabel tone="ok">{t('storageHealthy')}</DotLabel>
                ) : current.healthStatus === 'offline' ? (
                  <DotLabel tone="warn">{current.healthMessage || t('storageUnreachable')}</DotLabel>
                ) : (
                  <DotLabel tone="off">{t('storageNotChecked')}</DotLabel>
                )}
              </div>
              <button
                type="button"
                disabled={checking || loading}
                onClick={() => void handleCheckHealth()}
                className={adminButtonClass}
              >
                {checking ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <PlugZap className="size-3.5" aria-hidden="true" />
                )}
                {t('checkConnection')}
              </button>
            </div>
          ) : null}
        </SheetHeader>

        {loading || !form || !current ? (
          <div className="flex flex-1 flex-col gap-3 px-6 py-5">
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-36 w-full rounded-xl" />
          </div>
        ) : (
          <form id="edit-storage-form" className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
              <EditSection title={t('storageEditSectionBasics')}>
                <EditField label={t('storageName')} htmlFor="edit-storage-name">
                  <Input
                    id="edit-storage-name"
                    value={form.name}
                    onChange={(event) => updateForm({ name: event.target.value })}
                    required
                  />
                </EditField>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <SwitchCard
                    id="edit-storage-is-default"
                    title={t('storageWizardSetDefaultTitle')}
                    description={t('storageWizardSetDefaultDesc')}
                    checked={form.isDefault}
                    onCheckedChange={(checked) => updateForm({ isDefault: checked })}
                  />
                  <SwitchCard
                    id="edit-storage-is-enabled"
                    title={t('enabled')}
                    description={t('storageEditEnabledDesc')}
                    checked={form.isEnabled}
                    onCheckedChange={(checked) => updateForm({ isEnabled: checked })}
                  />
                </div>
              </EditSection>

              <EditSection title={t('storageEditSectionLocation')}>
                {form.kind === 'google_drive' ? (
                  <EditField label={t('storageFolderId')} htmlFor="edit-storage-bucket" hint={t('storageFolderIdHint')}>
                    <div className="flex gap-2">
                      <Input
                        id="edit-storage-bucket"
                        value={form.bucket}
                        onChange={(event) => updateForm({ bucket: event.target.value })}
                        placeholder="root"
                        className="flex-1 font-mono mouse:text-[13px]"
                      />
                      <button type="button" onClick={() => setBrowseOpen((v) => !v)} className={adminButtonClass}>
                        <FolderSearch className="size-3.5" aria-hidden="true" />
                        {browseOpen ? t('storageEditHideBrowser') : t('storageWizardLocationBrowse')}
                      </button>
                    </div>
                  </EditField>
                ) : (
                  <EditField label={t('storagePrefix')} htmlFor="edit-storage-prefix" hint={t('storagePrefixHint')}>
                    <div className="flex gap-2">
                      <Input
                        id="edit-storage-prefix"
                        value={form.prefix}
                        onChange={(event) => updateForm({ prefix: event.target.value })}
                        placeholder="media/"
                        className="flex-1 font-mono mouse:text-[13px]"
                      />
                      {form.kind === 'zpan' || form.kind === 'onedrive' ? (
                        <button type="button" onClick={() => setBrowseOpen((v) => !v)} className={adminButtonClass}>
                          <FolderSearch className="size-3.5" aria-hidden="true" />
                          {browseOpen ? t('storageEditHideBrowser') : t('storageWizardLocationBrowse')}
                        </button>
                      ) : null}
                    </div>
                  </EditField>
                )}

                {browseOpen && form.kind !== 's3' ? (
                  <FolderBrowser
                    storageId={current.id}
                    kind={form.kind}
                    endpoint={form.endpoint}
                    bucket={form.bucket}
                    credentials={credentialsPatch}
                    value={form.kind === 'google_drive' ? form.bucket : form.prefix}
                    onSelect={({ locator }) =>
                      updateForm(form.kind === 'google_drive' ? { bucket: locator || 'root' } : { prefix: locator })
                    }
                    onAuthorization={(authorization) => updateForm({ zpanAuthorization: authorization })}
                  />
                ) : null}

                <StorageDirectoriesFields
                  value={form.directories}
                  prefix={form.kind === 'google_drive' ? '' : form.prefix}
                  onChange={(directories) => {
                    setDirErrors({})
                    setDirConflictError(null)
                    updateForm({ directories })
                  }}
                  fieldErrors={dirErrors}
                  conflictError={dirConflictError}
                />

                {form.kind === 's3' ? (
                  <EditField
                    label={t('storageCapacityLimit')}
                    hint={t('storageCapacityLimitHint')}
                    error={capacityError}
                  >
                    <div className="flex gap-2">
                      <Input
                        aria-label={t('storageCapacityLimit')}
                        type="number"
                        min="0"
                        step="any"
                        value={form.capacityLimit}
                        onChange={(event) => {
                          setCapacityError(null)
                          updateForm({ capacityLimit: event.target.value })
                        }}
                        placeholder={t('storageCapacityLimitPlaceholder')}
                        className="flex-1"
                      />
                      <Select
                        value={form.capacityUnit}
                        onValueChange={(value) => {
                          if (value === 'GB' || value === 'TB') {
                            setCapacityError(null)
                            updateForm({ capacityUnit: value as CapacityUnit })
                          }
                        }}
                      >
                        <SelectTrigger aria-label={t('storageCapacityUnit')} className="w-24 shrink-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="GB">GB</SelectItem>
                            <SelectItem value="TB">TB</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>
                  </EditField>
                ) : null}
              </EditSection>

              <EditSection title={t('storageEditSectionConnection')}>
                {form.kind === 's3' ? (
                  <>
                    <EditField label={t('endpoint')} htmlFor="edit-storage-endpoint">
                      <Input
                        id="edit-storage-endpoint"
                        type="url"
                        value={form.endpoint}
                        onChange={(event) => updateForm({ endpoint: event.target.value })}
                        required
                      />
                    </EditField>
                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <EditField label={t('storageBucket')} htmlFor="edit-storage-s3-bucket">
                        <Input
                          id="edit-storage-s3-bucket"
                          value={form.bucket}
                          onChange={(event) => updateForm({ bucket: event.target.value })}
                          required
                        />
                      </EditField>
                      <EditField label={t('storageRegion')} htmlFor="edit-storage-region">
                        <Input
                          id="edit-storage-region"
                          value={form.region}
                          onChange={(event) => updateForm({ region: event.target.value })}
                          placeholder="auto"
                          required
                        />
                      </EditField>
                    </div>
                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <EditField label={t('storageAccessKeyId')} htmlFor="edit-storage-ak">
                        <Input
                          id="edit-storage-ak"
                          value={form.accessKeyId}
                          onChange={(event) => updateForm({ accessKeyId: event.target.value })}
                          placeholder={t('leaveBlankToKeep')}
                        />
                      </EditField>
                      <EditField label={t('storageSecretAccessKey')} htmlFor="edit-storage-sk">
                        <div className="relative">
                          <Input
                            id="edit-storage-sk"
                            type={showSecret ? 'text' : 'password'}
                            value={form.secretAccessKey}
                            onChange={(event) => updateForm({ secretAccessKey: event.target.value })}
                            placeholder={t('leaveBlankToKeep')}
                            className="pr-9"
                          />
                          <button
                            type="button"
                            aria-label={showSecret ? t('storageWizardHideSecret') : t('storageWizardShowSecret')}
                            onClick={() => setShowSecret((v) => !v)}
                            className="absolute inset-y-0 right-0 flex items-center px-2.5 text-ink-3 hover:text-ink"
                          >
                            {showSecret ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                          </button>
                        </div>
                      </EditField>
                    </div>
                    <SwitchCard
                      id="edit-storage-force-path-style"
                      title={t('storageForcePathStyle')}
                      description={t('storageEditForcePathStyleDesc')}
                      checked={form.forcePathStyle}
                      onCheckedChange={(checked) => updateForm({ forcePathStyle: checked })}
                    />
                  </>
                ) : null}

                {form.kind === 'zpan' ? (
                  <>
                    <EditField label={t('endpoint')} htmlFor="edit-storage-zpan-endpoint">
                      <Input
                        id="edit-storage-zpan-endpoint"
                        type="url"
                        value={form.endpoint}
                        onChange={(event) => updateForm({ endpoint: event.target.value, zpanAuthorization: '' })}
                        required
                      />
                    </EditField>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-glass px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <b className="block font-semibold text-[13px] text-ink">{t('storageWizardAuthorizeZpan')}</b>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {oauthPending
                            ? t('storageWizardZpanAuthorizing')
                            : form.zpanAuthorization
                              ? t('storageZpanReauthorizeHint')
                              : t('storageWizardAuthorized')}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={oauthPending}
                        onClick={() => void handleZpanReauthorize()}
                        className={adminButtonClass}
                      >
                        {oauthPending ? (
                          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : form.zpanAuthorization ? (
                          <Check className="size-3.5 text-ready" aria-hidden="true" />
                        ) : null}
                        {t('storageWizardReauthorize')}
                      </button>
                    </div>
                    {oauthError ? <p className="text-[12px] text-danger">{oauthError}</p> : null}
                  </>
                ) : null}

                {form.kind === 'google_drive' || form.kind === 'onedrive' ? (
                  <>
                    {form.kind === 'onedrive' ? (
                      <div className="grid gap-3.5 sm:grid-cols-2">
                        <EditField label={t('storageDrivePath')} htmlFor="edit-storage-onedrive-bucket">
                          <Input
                            id="edit-storage-onedrive-bucket"
                            value={form.bucket}
                            onChange={(event) => updateForm({ bucket: event.target.value })}
                            placeholder="me/drive"
                          />
                        </EditField>
                        <EditField label={t('storageTenantId')} htmlFor="edit-storage-tenant">
                          <Input
                            id="edit-storage-tenant"
                            value={form.tenantId}
                            onChange={(event) => updateForm({ tenantId: event.target.value })}
                            placeholder={t('leaveBlankToKeep')}
                          />
                        </EditField>
                      </div>
                    ) : null}

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <EditField label={t('storageClientId')} htmlFor="edit-storage-client-id">
                        <Input
                          id="edit-storage-client-id"
                          value={form.clientId}
                          onChange={(event) => updateForm({ clientId: event.target.value })}
                          placeholder={t('leaveBlankToKeep')}
                        />
                      </EditField>
                      <EditField label={t('storageClientSecret')} htmlFor="edit-storage-client-secret">
                        <div className="relative">
                          <Input
                            id="edit-storage-client-secret"
                            type={showSecret ? 'text' : 'password'}
                            value={form.clientSecret}
                            onChange={(event) => updateForm({ clientSecret: event.target.value })}
                            placeholder={t('leaveBlankToKeep')}
                            className="pr-9"
                          />
                          <button
                            type="button"
                            aria-label={showSecret ? t('storageWizardHideSecret') : t('storageWizardShowSecret')}
                            onClick={() => setShowSecret((v) => !v)}
                            className="absolute inset-y-0 right-0 flex items-center px-2.5 text-ink-3 hover:text-ink"
                          >
                            {showSecret ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                          </button>
                        </div>
                      </EditField>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-glass px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <b className="block font-semibold text-[13px] text-ink">
                          {form.kind === 'google_drive'
                            ? t('storageWizardAuthorizeGoogle')
                            : t('storageWizardAuthorizeMicrosoft')}
                        </b>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {oauthAccount
                            ? t('storageWizardAuthorizedAs', { account: oauthAccount })
                            : form.refreshToken
                              ? t('storageWizardAuthorized')
                              : t('storageEditReauthorizeHint')}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={oauthPending}
                        onClick={() => void handleOAuthReauthorize()}
                        className={adminButtonClass}
                      >
                        {oauthPending ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                        {t('storageWizardReauthorize')}
                      </button>
                    </div>
                    {oauthError ? <p className="text-[12px] text-danger">{oauthError}</p> : null}

                    <EditField label={t('storageRefreshToken')} htmlFor="edit-storage-refresh-token">
                      <Input
                        id="edit-storage-refresh-token"
                        type={showSecret ? 'text' : 'password'}
                        value={form.refreshToken}
                        onChange={(event) => updateForm({ refreshToken: event.target.value })}
                        placeholder={t('leaveBlankToKeep')}
                      />
                    </EditField>
                  </>
                ) : null}
              </EditSection>

              {submitError ? (
                <div className="flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
                  <AdminGlyph name="alert" className="text-danger" />
                  <span>{submitError}</span>
                </div>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-line border-t bg-glass px-6 py-3.5">
              <ConfirmDeleteButton
                label={t('delete')}
                title={t('deleteConfirmTitle')}
                description={t('deleteStorageConfirmDescription', { name: form.name })}
                onConfirm={handleDelete}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={adminButtonClass}
                  disabled={saving}
                  onClick={() => onOpenChange(false)}
                >
                  {t('cancel')}
                </button>
                <button type="submit" disabled={saving} className={adminButtonLightClass}>
                  {saving ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                  {t('saveChanges')}
                </button>
              </div>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  )
}

function EditSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5">
      <h3 className="font-semibold text-[12px] text-ink-3 uppercase tracking-[0.08em]">{title}</h3>
      <div className="flex flex-col gap-3.5">{children}</div>
    </section>
  )
}

function EditField({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string
  htmlFor?: string
  hint?: string
  error?: string | null
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="font-medium text-[12px] text-ink-3 uppercase tracking-[0.08em]">
        {label}
      </label>
      {children}
      {hint ? <p className="text-[12px] text-ink-3">{hint}</p> : null}
      {error ? <p className="text-[12px] text-danger">{error}</p> : null}
    </div>
  )
}

function SwitchCard({
  id,
  title,
  description,
  checked,
  onCheckedChange,
}: {
  id: string
  title: string
  description: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-glass px-3.5 py-3">
      <div className="min-w-0">
        <label htmlFor={id} className="block font-semibold text-[13px] text-ink">
          {title}
        </label>
        <span className="block text-[12px] text-ink-3">{description}</span>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}
