import { Search } from 'lucide-react'
import type { FormEvent } from 'react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export function GlobalSearchForm({ className, inputClassName }: { className: string; inputClassName: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inputId = useId()
  const [value, setValue] = useState('')
  const placeholder = t('searchPlaceholder')

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = value.trim()
    if (!query) return

    navigate(`${getSearchPath(pathname)}?q=${encodeURIComponent(query)}`)
  }

  return (
    <search aria-label={placeholder} className={cn('relative block', className)}>
      <form onSubmit={handleSubmit}>
        <label htmlFor={inputId} className="sr-only">
          {placeholder}
        </label>
        <Search
          aria-hidden="true"
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
        />
        <Input
          id={inputId}
          type="search"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          className={inputClassName}
        />
      </form>
    </search>
  )
}

function getSearchPath(pathname: string) {
  if (pathname.startsWith('/music')) return '/music'
  if (pathname.startsWith('/books')) return '/books'
  return '/'
}
