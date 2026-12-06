import { CompetitionCategory, Match, Prisma, Setting, TournamentField, User } from '@prisma/client'
import { prisma } from '../config/prisma'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'

export type OfficialActor = { uid: string; role: string }

export const refereeSummary = {
    uid: true, name: true, email: true, username: true, role: true,
    refereeCategory: true, refereeAvailable: true,
} satisfies Prisma.UserSelect

export const fieldWithReferee = { referee: { select: refereeSummary } } satisfies Prisma.TournamentFieldInclude

type Staff = Pick<User, 'uid' | 'role' | 'refereeCategory' | 'refereeAvailable'>
type OperationalField = TournamentField & { referee: Staff | null }
type Fixture = Pick<Match, 'uid' | 'tournamentId' | 'teamAId' | 'teamBId' | 'category' | 'status' | 'bestOf'
    | 'fieldId' | 'refereeId' | 'scheduledAt' | 'scheduledEndAt'>
type AvailableField = OperationalField & { refereeId: string }
type Reservation = Fixture & { start: number; end: number }
type DurationRules = Pick<Setting, 'roundDurationSoccer' | 'roundDurationSumo'>
type ReservedMatch = Fixture & { tournament: { settings: DurationRules | null } }
type ScheduleWindow = { startsAt: number; endsAt: number }
type AssignmentOptions = { startAt?: Date; turnoverMinutes?: number; actorId?: string }
type AssignMatch = { fieldId?: string; scheduledAt: Date; turnoverMinutes?: number; actorId?: string }
const operationsIsolation = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 }
const reservedStatuses = ['SCHEDULED', 'ONGOING', 'FINISHED'] as const
const minute = 60_000
const defaultTurnover = 2
const durationRules = { settings: { select: { roundDurationSoccer: true, roundDurationSumo: true } } } as const

const conflict = (message: string) => new HttpError(StatusCode.CONFLICT, message)

export async function lockTournamentOperations(tx: Prisma.TransactionClient, tournamentId: string) {
    const rows = await tx.$queryRaw<{ uid: string }[]>`SELECT uid FROM Tournament WHERE uid = ${tournamentId} FOR UPDATE`
    if (!rows.length) throw new HttpError(StatusCode.NOT_FOUND, 'Turnamen tidak ditemukan.')
}

export async function operationsTransaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await prisma.$transaction(callback, operationsIsolation)
        } catch (error) {
            const retryable = error instanceof Prisma.PrismaClientKnownRequestError
                && (error.code === 'P2034' || (error.code === 'P2010' && String(error.meta?.code) === '1213'))
            if (!retryable || attempt >= 3) throw error
            await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)))
        }
    }
}

export async function matchOperationsTransaction<T>(uid: string, callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    // Match.tournamentId cannot be reassigned. Resolve it before any Serializable read
    // so concurrent operations lock Tournament before they inspect Match rows.
    const match = await prisma.match.findUniqueOrThrow({ where: { uid }, select: { tournamentId: true } })
    return operationsTransaction(async (tx) => {
        await lockTournamentOperations(tx, match.tournamentId)
        return callback(tx)
    })
}

function fieldIsAvailable(field: OperationalField | null, category: CompetitionCategory | null): field is AvailableField {
    return Boolean(field && field.category === category && field.status === 'AVAILABLE' && field.refereeId
        && field.referee?.role === 'REFREE' && field.referee.refereeCategory === category && field.referee.refereeAvailable)
}

export async function assertOfficialAccess(tx: Prisma.TransactionClient, match: Fixture, actor: OfficialActor) {
    if (actor.role === 'ADMIN') return
    const forbidden = new HttpError(StatusCode.FORBIDDEN, 'Pertandingan ini tidak ditugaskan kepada akun wasit Anda.')
    if (actor.role !== 'REFREE' || match.refereeId !== actor.uid) throw forbidden
    if (match.status === 'FINISHED' || match.status === 'CANCELLED') return
    const field = match.fieldId && await tx.tournamentField.findUnique({
        where: { uid: match.fieldId }, include: fieldWithReferee,
    })
    if (!field || field.tournamentId !== match.tournamentId || field.category !== match.category
        || field.refereeId !== actor.uid || field.referee?.role !== 'REFREE' || field.referee.refereeCategory !== match.category) {
        throw forbidden
    }
}

async function fixtureIssue(tx: Prisma.TransactionClient, match: Fixture) {
    const { teamAId, teamBId } = match
    if (!teamAId || !teamBId) return 'Menunggu kedua tim ditentukan.'
    if (teamAId === teamBId) return 'Kedua slot berisi tim yang sama.'
    const teams = await tx.team.count({ where: { uid: { in: [teamAId, teamBId] }, category: match.category ?? undefined } })
    if (!match.category || teams !== 2) return 'Kategori kedua tim harus sesuai dengan pertandingan.'
    const predecessors = await tx.match.count({ where: {
        OR: [{ nextMatchWinId: match.uid }, { nextMatchLoseId: match.uid }],
        status: { notIn: ['FINISHED', 'CANCELLED'] },
    } })
    if (predecessors) return 'Menunggu pertandingan sumber selesai.'
    if (match.status !== 'SCHEDULED' && match.status !== 'ONGOING') return 'Status pertandingan belum mengizinkan pertandingan dimulai.'
    return null
}

function sharedResourceFilters(match: Fixture, fieldId: string, refereeId: string): Prisma.MatchWhereInput[] {
    const teamIds = [match.teamAId, match.teamBId].filter((value): value is string => Boolean(value))
    return [
        { fieldId },
        { refereeId },
        { teamAId: { in: teamIds } },
        { teamBId: { in: teamIds } },
    ]
}

async function operationalIssue(tx: Prisma.TransactionClient, match: Fixture, now: Date) {
    const initial = await fixtureIssue(tx, match)
    if (initial) return initial
    if (!match.fieldId || !match.refereeId) return 'Menunggu penugasan lapangan dan wasit.'
    const field = await tx.tournamentField.findUnique({ where: { uid: match.fieldId }, include: fieldWithReferee })
    if (!field || field.tournamentId !== match.tournamentId || field.category !== match.category) {
        return 'Kategori atau turnamen lapangan tidak sesuai.'
    }
    if (field.status === 'MAINTENANCE') return 'Lapangan sedang dalam pemeliharaan.'
    if (field.status === 'INACTIVE') return 'Lapangan sedang nonaktif.'
    if (!fieldIsAvailable(field, match.category) || field.refereeId !== match.refereeId) return 'Wasit yang ditugaskan belum tersedia.'
    if (match.status === 'SCHEDULED') {
        if (!match.scheduledAt) return 'Pertandingan belum memiliki jadwal.'
        if (match.scheduledAt > now) return null
    }
    const live = await tx.match.findMany({ where: {
        uid: { not: match.uid }, status: 'ONGOING',
        OR: sharedResourceFilters(match, field.uid, field.refereeId),
    }, select: { fieldId: true, refereeId: true } })
    if (live.some((other) => other.fieldId === field.uid)) return 'Lapangan sedang dipakai pertandingan lain.'
    if (live.some((other) => other.refereeId === field.refereeId)) return 'Wasit sedang menangani pertandingan lain.'
    if (live.length) return 'Salah satu tim masih bertanding.'
    return null
}

export async function assertMatchReady(tx: Prisma.TransactionClient, match: Fixture, actor: OfficialActor) {
    await assertOfficialAccess(tx, match, actor)
    const now = new Date()
    const issue = await operationalIssue(tx, match, now)
    if (issue) throw conflict(issue)
    if (match.status === 'SCHEDULED' && match.scheduledAt && match.scheduledAt > now) {
        throw conflict('Menunggu waktu mulai yang dijadwalkan.')
    }
}

export type MatchReadiness = {
    state: 'READY' | 'UPCOMING' | 'WAITING' | 'ONGOING' | 'HISTORY'
    reason: string | null
    delayed: boolean
}

export async function matchReadiness(tx: Prisma.TransactionClient, match: Fixture, now: Date): Promise<MatchReadiness> {
    if (match.status === 'FINISHED' || match.status === 'CANCELLED') return { state: 'HISTORY', reason: null, delayed: false }
    if (match.status === 'ONGOING') {
        return { state: 'ONGOING', reason: null, delayed: Boolean(match.scheduledEndAt && match.scheduledEndAt < now) }
    }
    const reason = await operationalIssue(tx, match, now)
    if (reason) return { state: 'WAITING', reason, delayed: Boolean(match.scheduledAt && match.scheduledAt <= now) }
    if (match.scheduledAt && match.scheduledAt > now) {
        return { state: 'UPCOMING', reason: 'Menunggu waktu mulai yang dijadwalkan.', delayed: false }
    }
    return { state: 'READY', reason: null, delayed: Boolean(match.scheduledEndAt && match.scheduledEndAt < now) }
}

function reservationDuration(fixture: Fixture, settings: DurationRules | null, turnover: number) {
    const gameMinutes = fixture.category === 'SOCCER'
        ? 2 * Math.max(0.25, settings?.roundDurationSoccer ?? 3)
        : Math.max(0.25, settings?.roundDurationSumo ?? 5)
    return (gameMinutes * Math.max(1, fixture.bestOf) + turnover) * minute
}

function reservation(match: ReservedMatch, now: number): Reservation[] {
    if (!match.scheduledAt && match.status !== 'ONGOING') return []
    const start = match.scheduledAt?.getTime() ?? now
    const duration = reservationDuration(match, match.tournament.settings, defaultTurnover)
    const plannedEnd = match.scheduledEndAt?.getTime() ?? start + duration
    const end = match.status === 'ONGOING' && plannedEnd <= now ? now + duration : plannedEnd
    return [{ ...match, start, end }]
}

function sharesResource(match: Fixture, field: AvailableField, block: Reservation) {
    const sharesTeam = Boolean((match.teamAId && (match.teamAId === block.teamAId || match.teamAId === block.teamBId))
        || (match.teamBId && (match.teamBId === block.teamAId || match.teamBId === block.teamBId)))
    return block.uid !== match.uid && (field.uid === block.fieldId || field.refereeId === block.refereeId || sharesTeam)
}

function nextFreeSlot(earliest: number, duration: number, blocks: Reservation[]) {
    let start = earliest
    for (const block of blocks) {
        if (block.start >= start + duration) break
        if (block.end > start) start = block.end
    }
    return { startsAt: start, endsAt: start + duration }
}

async function saveAssignment(tx: Prisma.TransactionClient, fixture: Fixture, field: AvailableField, slot: ScheduleWindow, actorId?: string) {
    const data = {
        fieldId: field.uid, refereeId: field.refereeId,
        scheduledAt: new Date(slot.startsAt), scheduledEndAt: new Date(slot.endsAt),
    }
    if (fixture.fieldId === data.fieldId && fixture.refereeId === data.refereeId
        && fixture.scheduledAt?.getTime() === slot.startsAt && fixture.scheduledEndAt?.getTime() === slot.endsAt) return false
    await tx.match.update({ where: { uid: fixture.uid }, data })
    await tx.matchAssignmentChange.create({ data: {
        matchId: fixture.uid, actorId,
        previousFieldId: fixture.fieldId, previousRefereeId: fixture.refereeId, previousScheduledAt: fixture.scheduledAt,
        ...data,
    } })
    return true
}

export async function autoAssignWithin(tx: Prisma.TransactionClient, tournamentId: string, options: AssignmentOptions = {}) {
    await lockTournamentOperations(tx, tournamentId)
    const tournament = await tx.tournament.findUniqueOrThrow({ where: { uid: tournamentId }, include: {
        ...durationRules,
        fields: { include: fieldWithReferee, orderBy: { code: 'asc' } },
    } })
    const fields = tournament.fields.filter((field): field is typeof field & AvailableField => fieldIsAvailable(field, field.category))

    const candidates = await tx.match.findMany({
        where: { tournamentId, status: 'SCHEDULED', teamAId: { not: null }, teamBId: { not: null } },
        orderBy: [{ createdAt: 'asc' }, { roundLabel: 'asc' }, { uid: 'asc' }],
    })
    if (!fields.length) return { assigned: 0, pending: candidates.length }
    const waiting = candidates.filter((match) => !match.scheduledAt || !match.scheduledEndAt
        || !fields.some((field) => field.uid === match.fieldId && field.category === match.category && field.refereeId === match.refereeId))
    if (!waiting.length) return { assigned: 0, pending: 0 }

    const now = Date.now()
    const earliest = Math.max(tournament.startDate.getTime(), options.startAt?.getTime() ?? now)
    const latest = tournament.endDate?.getTime() ?? Infinity
    const waitingIds = waiting.map(({ uid }) => uid)
    const teamIds = [...new Set(waiting.flatMap(({ teamAId, teamBId }) => [teamAId!, teamBId!]))]
    const existing = await tx.match.findMany({ where: {
        uid: { notIn: waitingIds },
        AND: [
            { status: { in: [...reservedStatuses] } },
            { OR: [{ scheduledAt: { not: null } }, { status: 'ONGOING' }] },
            { OR: [
                { fieldId: { in: fields.map(({ uid }) => uid) } },
                { refereeId: { in: fields.map(({ refereeId }) => refereeId) } },
                { teamAId: { in: teamIds } },
                { teamBId: { in: teamIds } },
            ] },
        ],
    }, include: { tournament: { include: durationRules } } })
    const reservations = existing.flatMap((match) => reservation(match, now))
    const fieldLoad = new Map<string, number>()
    for (const match of existing) {
        if (match.fieldId && match.tournamentId === tournamentId) fieldLoad.set(match.fieldId, 1 + (fieldLoad.get(match.fieldId) ?? 0))
    }

    let assigned = 0
    for (const match of waiting) {
        if (await fixtureIssue(tx, match)) continue
        const duration = reservationDuration(match, tournament.settings, options.turnoverMinutes ?? defaultTurnover)
        const possibilities = fields.filter(({ category }) => category === match.category).map((field) => {
            const blocks = reservations.filter((block) => sharesResource(match, field, block)).sort((a, b) => a.start - b.start)
            return { field, slot: nextFreeSlot(earliest, duration, blocks), load: fieldLoad.get(field.uid) ?? 0 }
        })
        possibilities.sort((a, b) => a.slot.startsAt - b.slot.startsAt || a.load - b.load || a.field.code.localeCompare(b.field.code))
        const best = possibilities[0]
        if (!best || best.slot.endsAt > latest) continue
        if (await saveAssignment(tx, match, best.field, best.slot, options.actorId)) assigned++
        reservations.push({
            ...match, fieldId: best.field.uid, refereeId: best.field.refereeId,
            start: best.slot.startsAt, end: best.slot.endsAt,
        })
        fieldLoad.set(best.field.uid, best.load + 1)
    }
    return { assigned, pending: waiting.length - assigned }
}

export function autoAssign(tournamentId: string, options: AssignmentOptions) {
    return operationsTransaction((tx) => autoAssignWithin(tx, tournamentId, options))
}

export async function assignMatch(uid: string, input: AssignMatch, restrictTournamentId?: string) {
    return matchOperationsTransaction(uid, async (tx) => {
        const match = await tx.match.findUniqueOrThrow({ where: { uid }, include: {
            tournament: { include: durationRules },
        } })
        if (restrictTournamentId && match.tournamentId !== restrictTournamentId) throw new HttpError(StatusCode.NOT_FOUND, 'Pertandingan tidak ditemukan di turnamen ini.')
        if (match.status !== 'SCHEDULED') throw conflict('Penugasan hanya bisa diubah sebelum pertandingan dimulai.')
        const issue = await fixtureIssue(tx, match)
        if (issue) throw conflict(issue)
        const fieldId = input.fieldId ?? match.fieldId
        if (!fieldId) throw conflict('Pilih lapangan terlebih dahulu.')
        const field = await tx.tournamentField.findUnique({ where: { uid: fieldId }, include: fieldWithReferee })
        if (!fieldIsAvailable(field, match.category) || field.tournamentId !== match.tournamentId) {
            throw conflict('Lapangan dan wasit harus tersedia dengan kategori yang sesuai pada turnamen ini.')
        }
        const startsAt = input.scheduledAt.getTime()
        const duration = input.turnoverMinutes === undefined && match.scheduledAt && match.scheduledEndAt
            ? match.scheduledEndAt.getTime() - match.scheduledAt.getTime()
            : reservationDuration(match, match.tournament.settings, input.turnoverMinutes ?? defaultTurnover)
        const endsAt = startsAt + duration
        if (startsAt < match.tournament.startDate.getTime() || (match.tournament.endDate && endsAt > match.tournament.endDate.getTime())) {
            throw conflict('Jadwal berada di luar rentang waktu turnamen.')
        }
        const now = Date.now()
        const candidates = await tx.match.findMany({ where: {
            uid: { not: uid },
            status: { in: [...reservedStatuses] },
            OR: sharedResourceFilters(match, field.uid, field.refereeId),
        }, include: { tournament: { include: durationRules } } })
        const occupied = candidates.flatMap((candidate) => reservation(candidate, now))
            .find((block) => block.start < endsAt && block.end > startsAt)
        if (occupied?.fieldId === field.uid) throw conflict('Lapangan memiliki pertandingan lain pada jadwal tersebut.')
        if (occupied?.refereeId === field.refereeId) throw conflict('Wasit memiliki pertandingan lain pada jadwal tersebut.')
        if (occupied) throw conflict('Salah satu tim memiliki pertandingan lain pada jadwal tersebut.')
        await saveAssignment(tx, match, field, { startsAt, endsAt }, input.actorId)
        return { matchId: uid, tournamentId: match.tournamentId }
    })
}

export const updateMatchSchedule = (uid: string, scheduledAt: Date, actorId?: string) => assignMatch(uid, { scheduledAt, actorId })

