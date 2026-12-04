import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { connectLive } from '@/lib/live'

/** Keeps the signed-in member's live connection open; a new member gets a new connection. */
export function LiveConnection({ userId }: { userId: string }) {
  const queryClient = useQueryClient()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the connection belongs to the member signed in.
  useEffect(() => connectLive(queryClient), [queryClient, userId])
  return null
}
