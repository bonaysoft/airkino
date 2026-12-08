export function isChineseLanguage(language: string | null | undefined): boolean {
  return Boolean(language?.trim().toLowerCase().startsWith('zh'))
}
