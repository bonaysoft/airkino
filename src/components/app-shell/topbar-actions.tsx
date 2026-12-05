import { ActivityIndicator } from '@/components/app-shell/activity-indicator'
import { ReleaseSearchTasksButton } from '@/components/app-shell/release-search-tasks'

export function TopbarActions() {
  return (
    <>
      <ActivityIndicator />
      <ReleaseSearchTasksButton />
    </>
  )
}
