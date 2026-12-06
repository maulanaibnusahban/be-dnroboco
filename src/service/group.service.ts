import { CompetitionCategory, Prisma } from '@prisma/client'
import { prisma } from '../config/prisma'
import { emitToTournament } from './socket.service'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'

export const publicTeam = { uid: true, name: true, logo: true, school: true, category: true } satisfies Prisma.TeamSelect

export const groupInclude = {
    teams: {
        include: { team: { select: publicTeam } },
        orderBy: [{ point: 'desc' }, { golDifferent: 'desc' }, { golScore: 'desc' }, { knockoutDifferent: 'desc' }, { knockoutScore: 'desc' }, { seed: 'asc' }, { uid: 'asc' }],
    },
} satisfies Prisma.GroupInclude

export const createGroupService = async (tournamentId: string) => {
    const groups = await prisma.$transaction(async (tx) => {
        const tournament = await tx.tournament.findUnique({ where: { uid: tournamentId }, select: { stageType: true } })
        if (!tournament) throw new HttpError(StatusCode.NOT_FOUND, 'Turnamen tidak ditemukan.')
        if (tournament.stageType === 'SINGLE_STAGE') {
            throw new HttpError(StatusCode.CONFLICT, 'Format playoff langsung tidak memakai grup.')
        }
        const existing = await tx.group.findMany({ where: { tournamentId }, include: groupInclude, orderBy: { name: 'asc' } })
        if (existing.length) return existing

        const registrations = await tx.registration.findMany({
            where: { tournamentId, status: 'APPROVED' },
            select: { team: { select: { uid: true, category: true } } },
            orderBy: [{ registeredAt: 'asc' }, { uid: 'asc' }],
        })
        if (!registrations.length) {
            throw new HttpError(StatusCode.CONFLICT, 'Belum ada tim yang terverifikasi.')
        }

        for (const category of Object.values(CompetitionCategory)) {
            const teamIds = [...new Set(registrations.filter(({ team }) => team.category === category).map(({ team }) => team.uid))]
            const count = Math.ceil(teamIds.length / 4)
            for (let index = 0; index < count; index++) {
                await tx.group.create({
                    data: {
                        tournamentId,
                        name: category + ' - Grup ' + (index + 1),
                        teams: {
                            create: teamIds
                                .filter((_, seed) => seed % count === index)
                                .map((teamId, seed) => ({ teamId, seed: seed + 1 })),
                        },
                    },
                })
            }
        }

        return tx.group.findMany({ where: { tournamentId }, include: groupInclude, orderBy: { name: 'asc' } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    emitToTournament(tournamentId, 'groups:generate', groups)
    return groups
}

export const getAllGroupsService = (tournamentId: string) => prisma.group.findMany({
    where: { tournamentId },
    include: groupInclude,
    orderBy: { name: 'asc' },
})
