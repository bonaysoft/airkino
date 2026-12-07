export interface FailureStreak {
  failures: number
  alerted: boolean
}

export interface FailureStreaks {
  recordHealthCheck(id: string, ok: boolean): Promise<FailureStreak | null>
  markFailureAlerted(id: string): Promise<void>
}
