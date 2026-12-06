import { CompetitionCategory, MatchPeriod, MatchPeriodEventType, MatchStatus, Prisma } from '@prisma/client'
import { prisma } from '../config/prisma'
import { publicTeam } from './group.service'
import { advancePlayoff, generatePlayoff } from './playoff.service'
import { emitToTournament } from './socket.service'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'
import { soccerClock } from './soccer-clock'
import {
    assertMatchReady, assertOfficialAccess, autoAssignWithin, lockTournamentOperations, matchOperationsTransaction, OfficialActor, updateMatchSchedule,
} from './operations.service'

export const matchInclude = {
    teamA: { select: publicTeam },
    teamB: { select: publicTeam },
    group: { select: { uid: true, name: true, tournamentId: true } },
    bracket: { select: { uid: true, name: true, type: true, round: true } },
    rounds: {
        orderBy: { roundNumber: 'asc' },
        include: {
            periods: {
                orderBy: { number: 'asc' },
                include: { events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
            },
        },
    },
    field: { select: { uid: true, code: true, name: true, category: true } },
    referee: { select: { uid: true, name: true } },
    Score: { orderBy: [{ createdAt: 'asc' }, { uid: 'asc' }] },
} satisfies Prisma.MatchInclude

type MatchWithDetails = Prisma.MatchGetPayload<{ include: typeof matchInclude }>
type Scores = MatchWithDetails['Score']
type RoundWithPeriods = MatchWithDetails['rounds'][number]
const serializable = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 }
const scoreFields = {
    GOAL: 'golScore',
    KNOCKOUT: 'knockout',
    PENALTY: 'pinalty',
    FOUL: 'foul',
    YELLOW_CARD: 'yellowCard',
    RED_CARD: 'redCard',
} as const
export type ScoreEvent = keyof typeof scoreFields

function points(score: Scores[number]) {
    return (score.golScore ?? 0) + (score.pinalty ?? 0) + (score.knockout ?? 0)
}

function getTeamPoints(scores: Scores, teamId: string | null) {
    return scores.reduce((total, score) => total + (score.teamId === teamId ? points(score) : 0), 0)
}

function presentRound({ periods, ...round }: RoundWithPeriods, match: MatchWithDetails, now = new Date()) {
    const scores = match.Score.filter(({ roundId }) => roundId === round.uid)
    return {
        ...round, startTime: round.createdAt,
        scoreA: getTeamPoints(scores, match.teamAId),
        scoreB: getTeamPoints(scores, match.teamBId),
        periods: periods.map((period) => {
            const periodScores = scores.filter(({ periodId }) => periodId === period.uid)
            return {
                uid: period.uid,
                number: period.number,
                durationMs: period.durationMs,
                startedAt: period.startedAt,
                endedAt: period.endedAt,
                scoreA: getTeamPoints(periodScores, match.teamAId),
                scoreB: getTeamPoints(periodScores, match.teamBId),
                ...soccerClock(period, now),
            }
        }),
    }
}

function forDisplay(team: MatchWithDetails['teamA']) {
    return team && { ...team, community: { name: team.school } }
}

const matchCategory = ({ category, teamA, teamB }: MatchWithDetails) => category ?? teamA?.category ?? teamB?.category

export function presentMatch(match: MatchWithDetails) {
    const { Score, teamA, teamB, rounds, ...data } = match
    const now = new Date()
    const periods = new Map(rounds.flatMap((round) => round.periods.map((period) => [period.uid, period] as const)))
    const scoreByRound = new Map<string, { scoreA: number; scoreB: number }>()
    const scoringFields = Object.entries(scoreFields) as [ScoreEvent, typeof scoreFields[ScoreEvent]][]
    const events = Score.flatMap((score) => {
        const previous = scoreByRound.get(score.roundId) ?? { scoreA: 0, scoreB: 0 }
        const total = {
            scoreA: previous.scoreA + (score.teamId === match.teamAId ? points(score) : 0),
            scoreB: previous.scoreB + (score.teamId === match.teamBId ? points(score) : 0),
        }
        scoreByRound.set(score.roundId, total)
        return scoringFields.filter(([, field]) => (score[field] ?? 0) > 0).map(([type, field]) => ({
            uid: score.uid + '-' + type,
            matchId: score.matchId,
            teamId: score.teamId,
            roundId: score.roundId,
            groupTeamId: score.groupTeamId,
            type,
            value: score[field]!,
            minute: Number(score.time) || 0,
            timestamp: score.createdAt,
            refereeId: score.refereeId,
            periodId: score.periodId,
            periodNumber: score.periodId ? periods.get(score.periodId)?.number ?? null : null,
            periodElapsedMs: score.periodElapsedMs,
            totalElapsedMs: score.totalElapsedMs,
            ...total,
        }))
    })
    const timelineEvents = rounds.flatMap((round) => round.periods.flatMap((period) => period.events.map((event) => ({
        uid: 'period-event-' + event.id,
        type: event.type,
        matchId: match.uid,
        roundId: round.uid,
        roundNumber: round.roundNumber,
        periodId: period.uid,
        periodNumber: period.number,
        teamId: null,
        refereeId: event.refereeId,
        periodElapsedMs: event.periodElapsedMs,
        totalElapsedMs: event.totalElapsedMs,
        scoreA: event.scoreA,
        scoreB: event.scoreB,
        timestamp: event.createdAt,
    }))))
    const category = matchCategory(match)
    const firstRound = rounds[0]
    const lastRound = rounds[rounds.length - 1]
    return {
        ...data,
        teamA: forDisplay(teamA),
        teamB: forDisplay(teamB),
        category,
        events,
        timelineEvents,
        clockAsOf: now,
        goalsA: category === 'SOCCER' ? getTeamPoints(Score, match.teamAId) : null,
        goalsB: category === 'SOCCER' ? getTeamPoints(Score, match.teamBId) : null,
        startedAt: firstRound?.createdAt ?? null,
        finishedAt: match.status === 'FINISHED' && lastRound ? lastRound.endTime : null,
        score: Score.map(({ golScore, knockout }) => ({ golScore: golScore ?? 0, knockout: Boolean(knockout) })),
        refree: match.referee,
        rounds: rounds.map((round) => presentRound(round, match, now)),
    }
}

async function findMatch(uid: string, tx: Prisma.TransactionClient = prisma) {
    return tx.match.findUniqueOrThrow({ where: { uid }, include: matchInclude })
}

export const matchDetail = async (uid: string) => presentMatch(await findMatch(uid))

export function getMatches(where: Prisma.MatchWhereInput, pagination?: { skip: number; take: number }) {
    return prisma.match.findMany({
        where: {
            AND: [where, { NOT: {
                status: 'CANCELLED',
                bracket: { is: { type: 'GRAND_FINAL', round: { gt: 1 } } },
                winnerId: null,
                scoreA: 0,
                scoreB: 0,
                rounds: { none: {} },
                Score: { none: {} },
            } }],
        },
        include: matchInclude,
        orderBy: [{ scheduledAt: 'asc' }, { roundLabel: 'asc' }, { uid: 'asc' }],
        ...pagination,
    }).then((matches) => matches.map(presentMatch))
}

export async function createMatches(tournamentId: string, playoffOnly = false) {
    await prisma.$transaction(async (tx) => {
        await lockTournamentOperations(tx, tournamentId)
        const tournament = await tx.tournament.findUniqueOrThrow({
            where: { uid: tournamentId },
            include: { settings: true },
        })
        if (playoffOnly || tournament.stageType === 'SINGLE_STAGE') {
            await generatePlayoff(tx, tournamentId)
            await autoAssignWithin(tx, tournamentId)
            return
        }
        const groups = await tx.group.findMany({
            where: { tournamentId },
            select: {
                uid: true,
                name: true,
                teams: { include: { team: { select: { category: true } } }, orderBy: { teamId: 'asc' } },
            },
        })
        if (!groups.length) throw new HttpError(StatusCode.CONFLICT, 'Buat grup sebelum membuat jadwal.')
        const data: Prisma.MatchCreateManyInput[] = []
        for (const group of groups) {
            group.teams.forEach((team, index) => {
                for (const opponent of group.teams.slice(index + 1)) {
                    data.push({
                        tournamentId,
                        groupId: group.uid,
                        teamAId: team.teamId,
                        teamBId: opponent.teamId,
                        category: team.team.category,
                        bestOf: tournament.settings?.groupBestOf ?? 1,
                        status: 'SCHEDULED',
                        roundLabel: group.name,
                    })
                }
            })
        }
        if (!data.length) throw new HttpError(StatusCode.CONFLICT, 'Diperlukan dua tim dalam setidaknya satu grup.')
        await tx.match.createMany({ data, skipDuplicates: true })
        await autoAssignWithin(tx, tournamentId)
    }, serializable)
    const matches = await getMatches({ tournamentId })
    emitToTournament(tournamentId, 'matches:generate', matches)
    return matches
}

export async function setMatchSchedule(uid: string, scheduledAt: Date, actorId: string) {
    await updateMatchSchedule(uid, scheduledAt, actorId)
    const match = await matchDetail(uid)
    emitToTournament(match.tournamentId, 'match:update', match)
    return match
}

function activeRound(match: MatchWithDetails) {
    const round = match.rounds.find(({ status }) => status === 'ACTIVE')
    if (!round || match.status !== 'ONGOING') {
        throw new HttpError(StatusCode.CONFLICT, 'Pertandingan tidak memiliki ronde aktif.')
    }
    return round
}

async function createActiveRound(tx: Prisma.TransactionClient, match: MatchWithDetails, actor: OfficialActor) {
    const settings = await tx.setting.findUnique({ where: { tournamentId: match.tournamentId } })
    const soccer = matchCategory(match) === 'SOCCER'
    const periodMinutes = soccer ? settings?.roundDurationSoccer ?? 3 : settings?.roundDurationSumo ?? 5
    const duration = soccer ? periodMinutes * 2 : periodMinutes
    const roundNumber = (match.rounds[match.rounds.length - 1]?.roundNumber ?? 0) + 1
    const now = new Date()
    const round = await tx.matchRound.create({
        data: {
            matchId: match.uid,
            roundNumber,
            duration,
            endTime: new Date(now.getTime() + duration * 60_000).toISOString(),
            ...(soccer && { periods: { create: { number: 1, durationMs: Math.round(periodMinutes * 60_000), runningSince: now, startedAt: now } } }),
        },
        include: matchInclude.rounds.include,
    })
    const firstHalf = round.periods[0]
    if (firstHalf) {
        const types: MatchPeriodEventType[] = roundNumber === 1 ? ['MATCH_STARTED', 'FIRST_HALF_STARTED'] : ['FIRST_HALF_STARTED']
        await logPeriodEvents(tx, match, round, firstHalf, types, actor, 0, now)
    }
    return round
}

export async function startRound(uid: string, tournamentId: string, actor: OfficialActor) {
    const round = await matchOperationsTransaction(uid, async (tx) => {
        const match = await findMatch(uid, tx)
        if (match.tournamentId !== tournamentId) throw new HttpError(StatusCode.NOT_FOUND, 'Pertandingan tidak ditemukan di turnamen ini.')
        await assertOfficialAccess(tx, match, actor)
        if ((match.status !== 'SCHEDULED' && match.status !== 'ONGOING') || !match.teamAId || !match.teamBId) {
            throw new HttpError(StatusCode.CONFLICT, 'Pertandingan belum siap atau sudah selesai.')
        }
        const existing = match.rounds.find(({ status }) => status === 'ACTIVE')
        if (existing) return presentRound(existing, match)

        await assertMatchReady(tx, match, actor)
        const created = await createActiveRound(tx, match, actor)
        await tx.match.update({ where: { uid }, data: { status: 'ONGOING' } })
        return presentRound(created, match)
    })
    emitToTournament(tournamentId, 'round:start', round)
    return round
}

async function updateStandings(tx: Prisma.TransactionClient, match: MatchWithDetails, winnerId: string | null) {
    if (!match.groupId || !match.teamAId || !match.teamBId) return
    const { groupId, teamAId, teamBId } = match
    const scoreA = getTeamPoints(match.Score, teamAId)
    const scoreB = getTeamPoints(match.Score, teamBId)
    const update = async (teamId: string, scored: number, conceded: number) => {
        const standing = await tx.groupTeam.findUniqueOrThrow({ where: { groupId_teamId: { groupId, teamId } } })
        const byCategory = matchCategory(match) === 'SUMO' ? {
            knockoutScore: (standing.knockoutScore ?? 0) + scored,
            knockoutConceded: (standing.knockoutConceded ?? 0) + conceded,
            knockoutDifferent: (standing.knockoutDifferent ?? 0) + scored - conceded,
        } : {
            golScore: (standing.golScore ?? 0) + scored,
            golConceded: (standing.golConceded ?? 0) + conceded,
            golDifferent: (standing.golDifferent ?? 0) + scored - conceded,
        }
        await tx.groupTeam.update({
            where: { uid: standing.uid },
            data: {
                ...byCategory,
                matchPlay: (standing.matchPlay ?? 0) + 1,
                point: (standing.point ?? 0) + (winnerId === teamId ? 3 : winnerId === null ? 1 : 0),
                updatedAt: new Date(),
            },
        })
    }
    await update(teamAId, scoreA, scoreB)
    await update(teamBId, scoreB, scoreA)
}

async function closeRound(tx: Prisma.TransactionClient, match: MatchWithDetails) {
    const round = activeRound(match)
    const details = presentRound(round, match)
    const roundWinner = details.scoreA === details.scoreB ? null : details.scoreA > details.scoreB ? match.teamAId : match.teamBId
    await tx.matchRound.update({
        where: { uid: round.uid },
        data: { winnerId: roundWinner, status: 'FINISHED', endTime: new Date().toISOString() },
    })
    const countWins = (teamId: string | null) => match.rounds.filter(({ status, winnerId }) => status === 'FINISHED' && winnerId === teamId).length
        + (roundWinner === teamId ? 1 : 0)
    const winsA = countWins(match.teamAId)
    const winsB = countWins(match.teamBId)
    const threshold = Math.ceil(match.bestOf / 2)
    const fullLength = round.roundNumber >= match.bestOf
    const decisive = winsA >= threshold || winsB >= threshold || (fullLength && winsA !== winsB)
    const finished = decisive || (fullLength && match.groupId !== null)
    const winnerId = finished && winsA !== winsB ? winsA > winsB ? match.teamAId : match.teamBId : null
    const matchScore = match.bestOf === 1 && matchCategory(match) !== 'SUMO'
        ? { scoreA: getTeamPoints(match.Score, match.teamAId), scoreB: getTeamPoints(match.Score, match.teamBId) }
        : { scoreA: winsA, scoreB: winsB }
    await tx.match.update({
        where: { uid: match.uid },
        data: { ...matchScore, winnerId, status: finished ? 'FINISHED' : 'ONGOING' },
    })
    if (finished) {
        await updateStandings(tx, match, winnerId)
        if (match.bracketId && match.category) {
            await advancePlayoff(tx, match.tournamentId, match.category)
            await autoAssignWithin(tx, match.tournamentId)
        }
    }
    return finished
}

export async function finishRound(uid: string, roundId: string | undefined, actor: OfficialActor) {
    const match = await matchOperationsTransaction(uid, async (tx) => {
        const current = await findMatch(uid, tx)
        await assertOfficialAccess(tx, current, actor)
        const last = current.rounds[current.rounds.length - 1]
        if (roundId && last?.uid !== roundId) {
            throw new HttpError(StatusCode.CONFLICT, 'Ronde aktif sudah berubah.')
        }
        if (last?.status === 'FINISHED') return presentMatch(current)
        if (last?.periods.length) throw new HttpError(StatusCode.CONFLICT, 'Tutup babak aktif Soccer melalui kontrol babak.')
        if (!roundId && matchCategory(current) === 'SUMO' && (last?.roundNumber ?? 0) > 1) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Sertakan ronde aktif untuk menutup ronde SUMO ini.')
        }
        await closeRound(tx, current)
        return presentMatch(await findMatch(uid, tx))
    })
    emitToTournament(match.tournamentId, 'match:update', match)
    return match
}

function priorPlayingTime(match: MatchWithDetails, roundNumber: number, periodNumber: number) {
    return match.rounds
        .filter((round) => round.roundNumber <= roundNumber)
        .flatMap((round) => round.periods.filter((period) => round.roundNumber < roundNumber || period.number < periodNumber))
        .reduce((elapsed, period) => elapsed + period.elapsedMs, 0)
}

async function logPeriodEvents(
    tx: Prisma.TransactionClient,
    match: MatchWithDetails,
    round: RoundWithPeriods,
    period: MatchPeriod,
    types: MatchPeriodEventType[],
    actor: OfficialActor | null,
    elapsedMs: number,
    now: Date,
) {
    const roundScores = match.Score.filter((score) => score.roundId === round.uid)
    const scoreA = getTeamPoints(roundScores, match.teamAId)
    const scoreB = getTeamPoints(roundScores, match.teamBId)
    const totalElapsedMs = priorPlayingTime(match, round.roundNumber, period.number) + elapsedMs
    await tx.matchPeriodEvent.createMany({
        data: types.map((type) => ({
            type,
            createdAt: now,
            periodId: period.uid,
            refereeId: actor?.uid,
            periodElapsedMs: elapsedMs,
            totalElapsedMs,
            scoreA,
            scoreB,
        })),
    })
}

async function normalizeTimeout(
    tx: Prisma.TransactionClient,
    match: MatchWithDetails,
    round: RoundWithPeriods,
    period: MatchPeriod,
    now: Date,
) {
    if (period.status !== 'TIMEOUT' || !period.timeoutUntil || period.timeoutUntil > now) return period
    const timeoutEnd = period.timeoutUntil
    const resumed = await tx.matchPeriod.update({
        where: { uid: period.uid },
        data: { status: 'RUNNING', runningSince: timeoutEnd, timeoutUntil: null },
    })
    await logPeriodEvents(tx, match, round, resumed, ['TIMEOUT_ENDED'], null, resumed.elapsedMs, timeoutEnd)
    return resumed
}

export type PeriodAction = 'START_SECOND_HALF' | 'PAUSE' | 'RESUME' | 'TIMEOUT' | 'FINISH'

export async function controlSoccerPeriod(
    uid: string,
    input: { roundId: string; periodId: string; action: PeriodAction },
    actor: OfficialActor,
) {
    const match = await matchOperationsTransaction(uid, async (tx) => {
        const current = await findMatch(uid, tx)
        await assertOfficialAccess(tx, current, actor)
        if (matchCategory(current) !== 'SOCCER') throw new HttpError(StatusCode.BAD_REQUEST, 'Kontrol babak hanya tersedia untuk Soccer.')
        const requestedRound = current.rounds.find(({ uid: roundId }) => roundId === input.roundId)
        const requestedPeriod = requestedRound?.periods.find(({ uid: periodId }) => periodId === input.periodId)
        if (!requestedPeriod) throw new HttpError(StatusCode.CONFLICT, 'Babak yang diminta tidak tersedia.')
        if (input.action === 'FINISH' && requestedPeriod.status === 'FINISHED') return presentMatch(current)

        const round = activeRound(current)
        if (input.roundId !== round.uid) throw new HttpError(StatusCode.CONFLICT, 'Ronde aktif sudah berubah.')
        const latest = round.periods[round.periods.length - 1]
        const now = new Date()

        if (input.action === 'START_SECOND_HALF') {
            if (requestedPeriod.number !== 1 || requestedPeriod.status !== 'FINISHED') {
                throw new HttpError(StatusCode.CONFLICT, 'Selesaikan Babak 1 sebelum memulai Babak 2.')
            }
            if (latest.number === 2) return presentMatch(current)
            const second = await tx.matchPeriod.create({
                data: {
                    roundId: round.uid,
                    number: 2,
                    durationMs: requestedPeriod.durationMs,
                    startedAt: now,
                    runningSince: now,
                },
            })
            await logPeriodEvents(tx, current, round, second, ['SECOND_HALF_STARTED'], actor, 0, now)
            return presentMatch(await findMatch(uid, tx))
        }

        if (latest.uid !== requestedPeriod.uid || latest.status === 'FINISHED') {
            throw new HttpError(StatusCode.CONFLICT, 'Babak aktif sudah berubah.')
        }

        const period = await normalizeTimeout(tx, current, round, latest, now)
        const clock = soccerClock(period, now)
        if (input.action === 'FINISH') {
            if (clock.remainingMs > 0) throw new HttpError(StatusCode.CONFLICT, 'Waktu babak masih berjalan.')
            await tx.matchPeriod.update({
                where: { uid: period.uid },
                data: { elapsedMs: clock.elapsedMs, status: 'FINISHED', runningSince: null, timeoutUntil: null, endedAt: now },
            })
            if (period.number === 1) {
                await logPeriodEvents(tx, current, round, period, ['FIRST_HALF_ENDED', 'HALF_TIME_STARTED'], actor, clock.elapsedMs, now)
            } else {
                const finished = await closeRound(tx, current)
                const events: MatchPeriodEventType[] = ['SECOND_HALF_ENDED', finished ? 'MATCH_FINISHED' : 'GAME_FINISHED']
                await logPeriodEvents(tx, current, round, period, events, actor, clock.elapsedMs, now)
            }
            return presentMatch(await findMatch(uid, tx))
        }

        if (input.action === 'RESUME') {
            if (clock.status === 'RUNNING') return presentMatch(await findMatch(uid, tx))
            if (clock.status !== 'PAUSED') throw new HttpError(StatusCode.CONFLICT, 'Babak sedang dalam timeout.')
            await tx.matchPeriod.update({ where: { uid: period.uid }, data: { status: 'RUNNING', runningSince: now } })
            await logPeriodEvents(tx, current, round, period, ['RESUME'], actor, clock.elapsedMs, now)
            return presentMatch(await findMatch(uid, tx))
        }

        if ((input.action === 'PAUSE' && clock.status === 'PAUSED') || (input.action === 'TIMEOUT' && clock.status === 'TIMEOUT')) {
            return presentMatch(current)
        }
        if (clock.status !== 'RUNNING' || clock.remainingMs <= 0) {
            throw new HttpError(StatusCode.CONFLICT, 'Babak tidak sedang berjalan.')
        }
        const timeout = input.action === 'TIMEOUT'
        await tx.matchPeriod.update({
            where: { uid: period.uid },
            data: {
                status: timeout ? 'TIMEOUT' : 'PAUSED',
                elapsedMs: clock.elapsedMs,
                runningSince: null,
                timeoutUntil: timeout ? new Date(now.getTime() + 60_000) : null,
            },
        })
        await logPeriodEvents(tx, current, round, period, [timeout ? 'TIMEOUT_STARTED' : 'PAUSE'], actor, clock.elapsedMs, now)
        return presentMatch(await findMatch(uid, tx))
    })
    emitToTournament(match.tournamentId, 'match:update', match)
    return match
}

export async function recordScore(uid: string, input: {
    teamId: string
    type: ScoreEvent
    value: number
    minute: number
    roundId?: string
    requestId?: string
    periodId?: string
}, actor: OfficialActor) {
    const match = await matchOperationsTransaction(uid, async (tx) => {
        const current = await findMatch(uid, tx)
        await assertOfficialAccess(tx, current, actor)
        const category = matchCategory(current)
        const type = category === 'SUMO' && input.type === 'GOAL' ? 'KNOCKOUT' : input.type
        if ((type === 'KNOCKOUT' && category !== 'SUMO') || (type === 'PENALTY' && category === 'SUMO')) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Jenis skor tidak sesuai dengan kategori.')
        }
        if (type === 'KNOCKOUT' && !input.roundId) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Sertakan ronde aktif untuk mencatat knockout.')
        }
        const field = scoreFields[type]
        const replay = input.requestId && current.Score.find(({ uid }) => uid === input.requestId)
        if (replay) {
            const wrongTime = replay.periodId ? replay.periodId !== input.periodId : replay.time !== String(input.minute)
            if (replay.teamId !== input.teamId || replay[field] !== input.value || wrongTime
                || (replay.refereeId && replay.refereeId !== actor.uid)
                || (input.roundId && replay.roundId !== input.roundId)) {
                throw new HttpError(StatusCode.CONFLICT, 'ID permintaan sudah digunakan untuk skor yang berbeda.')
            }
            return presentMatch(current)
        }
        const round = activeRound(current)
        if (input.roundId && input.roundId !== round.uid) {
            throw new HttpError(StatusCode.CONFLICT, 'Ronde aktif sudah berubah.')
        }
        if (input.teamId !== current.teamAId && input.teamId !== current.teamBId) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Tim bukan peserta pertandingan ini.')
        }
        const latestPeriod = round.periods[round.periods.length - 1]
        const now = new Date()
        let periodLog: { periodId: string; periodElapsedMs: number; totalElapsedMs: number } | undefined
        if (latestPeriod || input.periodId) {
            if (!latestPeriod || !input.roundId || input.periodId !== latestPeriod.uid) {
                throw new HttpError(StatusCode.CONFLICT, 'Babak aktif sudah berubah.')
            }
            const period = await normalizeTimeout(tx, current, round, latestPeriod, now)
            const clock = soccerClock(period, now)
            if (clock.status !== 'RUNNING' || clock.remainingMs <= 0) {
                throw new HttpError(StatusCode.CONFLICT, 'Aktivitas hanya dapat dicatat selama babak berjalan.')
            }
            periodLog = {
                periodId: period.uid,
                periodElapsedMs: clock.elapsedMs,
                totalElapsedMs: priorPlayingTime(current, round.roundNumber, period.number) + clock.elapsedMs,
            }
        }
        const groupTeam = current.groupId && await tx.groupTeam.findUnique({
            where: { groupId_teamId: { groupId: current.groupId, teamId: input.teamId } },
            select: { uid: true },
        })
        const created = await tx.logScore.create({
            data: {
                uid: input.requestId,
                matchId: uid,
                roundId: round.uid,
                teamId: input.teamId,
                groupTeamId: groupTeam ? groupTeam.uid : null,
                time: String(periodLog ? Math.floor(periodLog.periodElapsedMs / 60_000) : input.minute),
                createdAt: now,
                refereeId: actor.uid,
                ...periodLog,
                [field]: input.value,
            },
        })
        current.Score.push(created)
        if (type === 'KNOCKOUT') {
            const finished = await closeRound(tx, current)
            if (!finished) await createActiveRound(tx, current, actor)
        } else if (periodLog && current.bestOf === 1) {
            await tx.match.update({
                where: { uid },
                data: { scoreA: getTeamPoints(current.Score, current.teamAId), scoreB: getTeamPoints(current.Score, current.teamBId) },
            })
        }
        return presentMatch(await findMatch(uid, tx))
    })
    emitToTournament(match.tournamentId, 'match:update', match)
    return match
}

export function matchListOptions(input: {
    tournamentId?: string
    category?: CompetitionCategory
    search?: string
    teamId?: string
    status?: MatchStatus[]
}) {
    const { tournamentId, category, search, teamId, status } = input
    const filters: Prisma.MatchWhereInput[] = []
    if (teamId) filters.push({ OR: [{ teamAId: teamId }, { teamBId: teamId }] })
    if (search) filters.push({ OR: [{ teamA: { name: { contains: search } } }, { teamB: { name: { contains: search } } }] })
    return {
        tournamentId,
        category,
        status: status && { in: status },
        teamAId: { not: null },
        teamBId: { not: null },
        AND: filters,
    } satisfies Prisma.MatchWhereInput
}
