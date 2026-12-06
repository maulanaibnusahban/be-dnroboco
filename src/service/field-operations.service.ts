import { CompetitionCategory, FieldStatus, Prisma } from '@prisma/client'
import { prisma } from '../config/prisma'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'
import { emitToTournament } from './socket.service'
import { matchDetail, matchInclude, presentMatch } from './match.service'
import {
    assertOfficialAccess, autoAssignWithin, fieldWithReferee, lockTournamentOperations, matchReadiness,
    operationsTransaction, refereeSummary, type MatchReadiness, type OfficialActor,
} from './operations.service'

type FieldInput = {
    code: string
    name: string
    category: CompetitionCategory
    status: FieldStatus
    refereeId?: string | null
}
type RefereeUpdate = { username?: string | null; category?: CompetitionCategory | null; available?: boolean }

const visibleMatches: Prisma.MatchWhereInput = {
    NOT: [
        { status: 'CANCELLED' },
        { bracket: { is: { type: 'GRAND_FINAL', round: { gt: 1 } } } },
    ],
}

function assignmentConflict(message: string) {
    return new HttpError(StatusCode.CONFLICT, message)
}

export async function saveField(tournamentId: string, input: FieldInput | Partial<FieldInput>, actorId: string, fieldId?: string) {
    const saved = await operationsTransaction(async (tx) => {
        await lockTournamentOperations(tx, tournamentId)
        const previous = fieldId && await tx.tournamentField.findFirst({ where: { uid: fieldId, tournamentId } })
        if (fieldId && !previous) throw new HttpError(StatusCode.NOT_FOUND, 'Lapangan tidak ditemukan di turnamen ini.')
        const category = input.category ?? (previous && previous.category)
        if (!category) throw new HttpError(StatusCode.BAD_REQUEST, 'Kategori lapangan diperlukan.')
        const refereeId = input.refereeId !== undefined ? input.refereeId : previous ? previous.refereeId : null
        const status = input.status ?? (previous ? previous.status : 'AVAILABLE')
        if (refereeId) {
            const referee = await tx.user.findUnique({ where: { uid: refereeId }, select: refereeSummary })
            if (referee?.role !== 'REFREE' || referee.refereeCategory !== category) {
                throw assignmentConflict('Pilih akun wasit dengan kategori yang sama dengan lapangan.')
            }
        }
        if (previous) {
            const assignments = await tx.match.findMany({ where: { fieldId: previous.uid }, select: { status: true } })
            if (category !== previous.category && assignments.length) throw assignmentConflict('Kategori lapangan dengan riwayat atau jadwal pertandingan tidak bisa diubah.')
            const changesOperations = category !== previous.category || refereeId !== previous.refereeId || status !== previous.status
            if (changesOperations && assignments.some((match) => match.status === 'ONGOING')) {
                throw assignmentConflict('Lapangan atau wasit tidak bisa diubah saat pertandingan masih berjalan.')
            }
        }
        const saved = previous
            ? await tx.tournamentField.update({
                where: { uid: previous.uid }, data: { ...input, refereeId, status }, include: fieldWithReferee,
            })
            : await tx.tournamentField.create({
                data: { tournamentId, code: input.code!, name: input.name!, category, status, refereeId },
                include: fieldWithReferee,
            })
        const assignment = await autoAssignWithin(tx, tournamentId, { actorId })
        return { ...saved, assignment }
    })
    emitToTournament(tournamentId, 'operations:update', { tournamentId })
    return saved
}

export async function deleteUnusedField(tournamentId: string, fieldId: string) {
    return operationsTransaction(async (tx) => {
        await lockTournamentOperations(tx, tournamentId)
        const field = await tx.tournamentField.findFirst({ where: { uid: fieldId, tournamentId } })
        if (!field) throw new HttpError(StatusCode.NOT_FOUND, 'Lapangan tidak ditemukan di turnamen ini.')
        if (await tx.match.count({ where: { fieldId } })) throw assignmentConflict('Nonaktifkan lapangan untuk mempertahankan jadwal dan riwayat pertandingan.')
        await tx.tournamentField.delete({ where: { uid: fieldId } })
    }).then(() => {
        emitToTournament(tournamentId, 'operations:update', { tournamentId })
        return { fieldId }
    })
}

export async function updateReferee(uid: string, input: RefereeUpdate, actorId: string) {
    const result = await operationsTransaction(async (tx) => {
        const referee = await tx.user.findFirst({ where: { uid, role: 'REFREE' }, select: refereeSummary })
        if (!referee) throw new HttpError(StatusCode.NOT_FOUND, 'Akun wasit tidak ditemukan.')
        const assignedFields = await tx.tournamentField.findMany({ where: { refereeId: uid }, orderBy: { tournamentId: 'asc' } })
        for (const field of assignedFields) await lockTournamentOperations(tx, field.tournamentId)
        if (input.category !== undefined && assignedFields.some((field) => field.category !== input.category)) {
            throw assignmentConflict('Lepaskan penugasan lapangan sebelum mengubah kategori wasit.')
        }
        if ((input.available === false || (input.category !== undefined && input.category !== referee.refereeCategory))
            && await tx.match.count({ where: { refereeId: uid, status: 'ONGOING' } })) {
            throw assignmentConflict('Wasit sedang menangani pertandingan.')
        }
        const updated = await tx.user.update({
            where: { uid }, data: {
                username: input.username, refereeCategory: input.category, refereeAvailable: input.available,
            }, select: refereeSummary,
        })
        for (const field of assignedFields) await autoAssignWithin(tx, field.tournamentId, { actorId })
        return { updated, tournamentIds: assignedFields.map(({ tournamentId }) => tournamentId) }
    })
    for (const tournamentId of result.tournamentIds) emitToTournament(tournamentId, 'operations:update', { tournamentId })
    return result.updated
}

type FindScope = { tournamentId: string; refereeId?: never } | { refereeId: string; tournamentId?: never }

async function readOperations(scope: FindScope) {
    const tournamentId = scope.tournamentId
    const refereeId = scope.refereeId
    return prisma.$transaction(async (tx) => {
        if (tournamentId) await tx.tournament.findUniqueOrThrow({ where: { uid: tournamentId }, select: { uid: true } })
        const [fields, matches] = await Promise.all([
            tx.tournamentField.findMany({ where: { tournamentId, refereeId }, include: fieldWithReferee, orderBy: [
                { tournament: { startDate: 'asc' } }, { category: 'asc' }, { code: 'asc' },
            ] }),
            tx.match.findMany({ where: {
                ...visibleMatches,
                tournamentId,
                ...(refereeId && {
                    refereeId,
                    OR: [{ status: 'FINISHED' }, { field: { refereeId } }],
                }),
            }, include: matchInclude, orderBy: [{ scheduledAt: 'asc' }, { roundLabel: 'asc' }, { uid: 'asc' }] }),
        ])
        const now = new Date()
        const data = await Promise.all(matches.map(async (match) => ({
            ...presentMatch(match), readiness: await matchReadiness(tx, match, now),
        })))
        return { fields: fields.map((field) => {
            const assigned = data.filter((match) => match.fieldId === field.uid)
            const currentMatch = assigned.find((match) => match.status === 'ONGOING') ?? null
            return {
                ...field, availability: currentMatch ? 'OCCUPIED' as const : field.status,
                currentMatch, upcomingMatches: assigned.filter(({ readiness }) => readiness.state !== 'HISTORY' && readiness.state !== 'ONGOING'),
            }
        }), matches: data, summary: countReadiness(data) }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
}

function countReadiness(matches: { readiness: MatchReadiness; fieldId: string | null }[]) {
    return {
        assigned: matches.filter((match) => match.fieldId).length,
        completed: matches.filter((match) => match.readiness.state === 'HISTORY').length,
        ready: matches.filter((match) => match.readiness.state === 'READY').length,
        upcoming: matches.filter((match) => match.readiness.state === 'UPCOMING').length,
        waiting: matches.filter((match) => match.readiness.state === 'WAITING').length,
        ongoing: matches.filter((match) => match.readiness.state === 'ONGOING').length,
        delayed: matches.filter((match) => match.readiness.delayed).length,
    }
}

export async function tournamentOperations(tournamentId: string) {
    const [data, referees] = await Promise.all([
        readOperations({ tournamentId }),
        prisma.user.findMany({ where: { role: 'REFREE' }, select: refereeSummary, orderBy: { name: 'asc' } }),
    ])
    return { ...data, referees }
}

export async function refereeOperations(uid: string) {
    const referee = await prisma.user.findFirst({ where: { uid, role: 'REFREE' }, select: refereeSummary })
    if (!referee) throw new HttpError(StatusCode.FORBIDDEN, 'Dashboard ini tersedia untuk akun wasit.')
    return { ...await readOperations({ refereeId: uid }), referee }
}

export async function officialMatch(uid: string, actor: OfficialActor) {
    const match = await prisma.match.findUniqueOrThrow({ where: { uid }, include: matchInclude })
    await assertOfficialAccess(prisma, match, actor)
    return { ...presentMatch(match), readiness: await matchReadiness(prisma, match, new Date()) }
}

export async function emitAssignmentUpdate(tournamentId: string, uid?: string) {
    emitToTournament(tournamentId, 'operations:update', { tournamentId })
    if (uid) emitToTournament(tournamentId, 'match:update', await matchDetail(uid))
}
