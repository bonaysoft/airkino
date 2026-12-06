// The run of failed health checks a node, a storage or an indexer keeps on its own row, which
// tells the administrators once a run is long enough.

/** A run of failed health checks on one node, storage or indexer, kept on its own row. */
export interface FailureStreak {
  failures: number
  /** The administrators were told about this run. */
  alerted: boolean
}

export interface FailureStreaks {
  /**
   * Records one health check: a pass ends the run of failures, a failure adds one to it. Returns
   * the run as it stands, or null when the row is gone.
   */
  recordHealthCheck(id: string, ok: boolean): Promise<FailureStreak | null>
  markFailureAlerted(id: string): Promise<void>
}
