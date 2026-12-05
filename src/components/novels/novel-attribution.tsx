export function NovelAttribution({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => event.stopPropagation()}
      className="text-xs text-ink-2 underline underline-offset-2 hover:text-ink"
    >
      {URL.parse(href)?.hostname}
    </a>
  )
}
