import { Prisma } from '@prisma/client'
import { prisma } from '../config/prisma'
import { groupInclude, publicTeam } from './group.service'
import { matchInclude, presentMatch } from './match.service'
import { getTournamentResults, isLegacyGrandFinalReset } from './tournament-results.service'
import { emitToTournament, io } from './socket.service'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'

export const createTournamentService = async (data: Omit<Prisma.TournamentCreateInput, 'settings'>) => {
    const tournament = await prisma.tournament.create({
        data: { ...data, settings: { create: {} } },
        include: { settings: true },
    })
    io?.emit('tournament:created', tournament)
    return tournament
}

export const updateTournamentService = async (uid: string, data: Prisma.TournamentUpdateInput) => {
    const tournament = await prisma.$transaction(async (tx) => {
        const current = await tx.tournament.findUniqueOrThrow({
            where: { uid },
            include: { _count: { select: { groups: true, matches: true } } },
        })
        const startDate = data.startDate ?? current.startDate
        const endDate = data.endDate === undefined ? current.endDate : data.endDate
        if (startDate instanceof Date && endDate instanceof Date && endDate < startDate) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Tanggal selesai mendahului tanggal mulai.')
        }
        const changesFormat = (data.stageType !== undefined && data.stageType !== current.stageType)
            || (data.playoffType !== undefined && data.playoffType !== current.playoffType)
        if (changesFormat && (current._count.groups || current._count.matches)) {
            throw new HttpError(StatusCode.CONFLICT, 'Format tidak dapat diubah setelah grup atau jadwal dibuat.')
        }
        const updated = await tx.tournament.update({ where: { uid }, data })
        return { previousImage: current.image, updated }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    emitToTournament(uid, 'tournament:update', tournament.updated)
    return tournament
}

export const getAllTournamentService = async () => {
    const tournaments = await prisma.tournament.findMany({
        include: { _count: { select: { registrations: { where: { status: 'APPROVED' } } } } },
        orderBy: [{ startDate: 'desc' }, { uid: 'asc' }],
    })
    return tournaments.map(({ _count, ...tournament }) => ({ ...tournament, totalTeam: _count.registrations }))
}

export const getDetailTournamentBySlugService = async (slug: string) => {
    const tournament = await prisma.tournament.findUniqueOrThrow({
        where: { slug },
        include: {
            registrations: {
                select: { uid: true, status: true, team: { select: publicTeam } },
                where: { status: 'APPROVED' },
            },
            groups: { include: groupInclude, orderBy: { name: 'asc' } },
            settings: true,
            brackets: { orderBy: [{ type: 'asc' }, { round: 'asc' }] },
            matches: { include: matchInclude, orderBy: [{ createdAt: 'asc' }, { uid: 'asc' }] },
        },
    })
    const { brackets, matches: recordedMatches, ...detail } = tournament
    const legacyResets = recordedMatches.filter((match) => isLegacyGrandFinalReset(match.bracket))
    const legacyResetIds = new Set(legacyResets.map(({ uid }) => uid))
    const matches = recordedMatches.filter(({ uid }) => !legacyResetIds.has(uid)).map((match) => presentMatch({
        ...match,
        nextMatchWinId: match.nextMatchWinId && legacyResetIds.has(match.nextMatchWinId) ? null : match.nextMatchWinId,
        nextMatchLoseId: match.nextMatchLoseId && legacyResetIds.has(match.nextMatchLoseId) ? null : match.nextMatchLoseId,
    }))
    const archivedResetMatches = legacyResets.filter(({ status, rounds, Score, scoreA, scoreB, winnerId }) =>
        status === 'ONGOING' || status === 'FINISHED' || Boolean(winnerId)
        || scoreA > 0 || scoreB > 0 || rounds.length > 0 || Score.length > 0,
    ).map(presentMatch)
    return {
        ...detail,
        brackets: brackets.filter((bracket) => !isLegacyGrandFinalReset(bracket)),
        matches,
        archivedResetMatches,
        ...getTournamentResults(detail, matches, archivedResetMatches),
    }
}

export const deleteTournamentService = async (uid: string) => {
    const tournament = await prisma.$transaction(async (tx) => {
        const current = await tx.tournament.findUniqueOrThrow({
            where: { uid },
            include: { _count: { select: { registrations: true, groups: true, brackets: true, matches: true, certificates: true } } },
        })
        if (Object.values(current._count).some((count) => count > 0)) {
            throw new HttpError(StatusCode.CONFLICT, 'Turnamen masih memiliki data operasional.')
        }
        await tx.setting.deleteMany({ where: { tournamentId: uid } })
        return tx.tournament.delete({ where: { uid } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    emitToTournament(uid, 'tournament:delete', { uid })
    return tournament
}

export const updateSettingService = async (tournamentId: string, data: Prisma.SettingUpdateInput) => {
    const settings = await prisma.setting.update({ where: { tournamentId }, data })
    emitToTournament(tournamentId, 'setting:update', settings)
    return settings
}
