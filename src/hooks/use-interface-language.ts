import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/auth'
import { type SessionState, sessionQueryKey } from '@/lib/identity'
import { chooseAccountLanguage, type InterfaceLanguageChoice } from '@/lib/interface-language'

/** The signed-in member's interface language choice, and a setter that saves it on the account. */
export function useInterfaceLanguageChoice(): [InterfaceLanguageChoice, (choice: InterfaceLanguageChoice) => void] {
  const { t } = useTranslation()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: chooseAccountLanguage,
    onSuccess: (language) =>
      queryClient.setQueryData<SessionState>(sessionQueryKey, (session) =>
        session?.user ? { ...session, user: { ...session.user, interfaceLanguage: language } } : session,
      ),
    onError: () => toast.error(t('interfaceLanguageSaveFailed')),
  })
  const choice = (save.isPending && save.variables) || user.interfaceLanguage || 'browser'
  return [choice, (next) => save.mutate(next)]
}
