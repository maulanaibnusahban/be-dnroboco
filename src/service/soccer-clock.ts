import type { MatchPeriod } from '@prisma/client'

export function soccerClock(period: MatchPeriod, now: Date) {
    const timeoutExpired = period.status === 'TIMEOUT' && period.timeoutUntil !== null && period.timeoutUntil <= now
    const status = timeoutExpired ? 'RUNNING' : period.status
    const since = timeoutExpired ? period.timeoutUntil : period.runningSince
    const playingMs = status === 'RUNNING' && since ? Math.max(0, now.getTime() - since.getTime()) : 0
    const elapsedMs = Math.min(period.durationMs, period.elapsedMs + playingMs)

    return {
        status,
        elapsedMs,
        remainingMs: period.durationMs - elapsedMs,
        timeoutUntil: status === 'TIMEOUT' ? period.timeoutUntil : null,
    }
}

