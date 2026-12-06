import { Prisma, type Attendance, type CompetitionCategory, type RegistrationStatus, type RoleParticipant } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import { prisma } from '../config/prisma'
import { comparePassword, hashPassword } from '../utils/func/global'
import { HttpError } from '../utils/func/http-error'
import { sendQrImage } from '../utils/func/mailer'
import { StatusCode } from '../utils/types/types'
import { removeTeamImages } from '../utils/upload'
import { matchInclude, presentMatch } from './match.service'

type RegistrationParticipant = {
    name: string
    roleInTeam: RoleParticipant
    phone?: string
    twibbon?: string
    image?: string
    identityCardImage?: string
}

export type TeamRegistrationInput = {
    name: string
    email: string
    communityName: string
    password: string
    category: CompetitionCategory
    tournamentId: string
    logo?: string
    invoice?: string
    participants: RegistrationParticipant[]
}

export const publicTeamSelect = {
    uid: true,
    name: true,
    school: true,
    category: true,
    logo: true,
    community: { select: { uid: true, name: true } },
} satisfies Prisma.TeamSelect

const registrationSelect = {
    uid: true,
    teamId: true,
    tournamentId: true,
    tournament: { select: { name: true, slug: true } },
    qrUrl: true,
    status: true,
    invoice: true,
    twibbon: true,
    registeredAt: true,
    verifiedAt: true,
    createdAt: true,
    updatedAt: true,
    attendance: true,
} satisfies Prisma.RegistrationSelect

const teamSelect = {
    ...publicTeamSelect,
    email: true,
    communityId: true,
    createdAt: true,
    updatedAt: true,
    participants: { orderBy: [{ roleInTeam: 'asc' }, { createdAt: 'asc' }] },
    registrations: { select: registrationSelect, orderBy: [{ registeredAt: 'desc' }, { uid: 'asc' }] },
    groupTeams: { orderBy: [{ createdAt: 'desc' }, { uid: 'asc' }] },
} satisfies Prisma.TeamSelect

type TeamDetails = Prisma.TeamGetPayload<{ select: typeof teamSelect }>

export const formatRegistration = <T extends { attendance: Attendance | null }>(registration: T) => ({
    ...registration,
    attendeance: registration.attendance,
})

const formatTeam = (team: TeamDetails) => ({
    ...team,
    registrations: team.registrations.map(formatRegistration),
})

export const getTeamByNameService = (name: string) => prisma.team.findUnique({ where: { name } })

async function findTeam(uid: string) {
    const team = await prisma.team.findUnique({ where: { uid }, select: teamSelect })
    if (!team) throw new HttpError(StatusCode.NOT_FOUND, 'Tim tidak ditemukan.')
    return team
}

export async function getAllTeamsService(filters: {
    search?: string
    category?: CompetitionCategory
    status?: RegistrationStatus
    take?: number
    skip?: number
}) {
    const { search, category, status, take, skip } = filters
    const teams = await prisma.team.findMany({
        where: {
            category,
            registrations: status ? { some: { status } } : undefined,
            OR: search ? [
                { name: { contains: search } },
                { email: { contains: search } },
                { community: { name: { contains: search } } },
                { school: { contains: search } },
            ] : undefined,
        },
        orderBy: [{ createdAt: 'desc' }, { uid: 'asc' }],
        skip,
        take,
        select: teamSelect,
    })
    return teams.map(formatTeam)
}

export async function getProfileTeamService(uid: string) {
    const team = await findTeam(uid)
    return { ...formatTeam(team), community: team.community?.name ?? team.school }
}

export async function createTeamService(data: TeamRegistrationInput) {
    const { tournamentId, communityName, participants, invoice, password, ...teamData } = data
    const tournament = await prisma.tournament.findUnique({ where: { uid: tournamentId }, select: { uid: true } })
    if (!tournament) throw new HttpError(StatusCode.NOT_FOUND, 'Turnamen tidak ditemukan.')

    const hashedPassword = await hashPassword(password)
    const register = () => prisma.$transaction(async (tx) => {
        const staff = await tx.user.findUnique({ where: { email: data.email }, select: { uid: true } })
        if (staff) throw new HttpError(StatusCode.CONFLICT, 'Email sudah digunakan.')

        const community = await tx.community.upsert({
            where: { name: communityName },
            create: { name: communityName },
            update: {},
        })
        const team = await tx.team.create({
            data: {
                ...teamData,
                school: community.name,
                password: hashedPassword,
                communityId: community.uid,
                participants: { create: participants },
                registrations: { create: { tournamentId, invoice } },
            },
            select: teamSelect,
        })
        const responseTeam = formatTeam(team)
        return { team: responseTeam, participants: responseTeam.participants }
    }, { isolationLevel: 'Serializable' })

    try {
        return await register()
    } catch (error) {
        if (isConstraint(error, 'P2002') && String(error.meta?.target).includes('Community')) {
            return await register()
        }
        if (isConstraint(error, 'P2002')) throw new HttpError(StatusCode.CONFLICT, 'Nama tim atau email sudah digunakan.')
        throw error
    }
}

function isConstraint(error: unknown, code: string): error is Prisma.PrismaClientKnownRequestError {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

export async function updateProfileTeamService(
    uid: string,
    changes: { name?: string; logo?: string; password?: string; currentPassword?: string },
) {
    const team = await prisma.team.findUnique({ where: { uid }, select: { logo: true, password: true, updatedAt: true } })
    if (!team) throw new HttpError(StatusCode.NOT_FOUND, 'Tim tidak ditemukan.')
    let password
    if (changes.password) {
        if (!changes.currentPassword || !(await comparePassword(changes.currentPassword, team.password))) {
            throw new HttpError(StatusCode.BAD_REQUEST, 'Kata sandi saat ini salah.')
        }
        password = await hashPassword(changes.password)
    }

    try {
        const updated = await prisma.team.update({
            where: { uid, updatedAt: team.updatedAt },
            data: {
                name: changes.name,
                logo: changes.logo,
                ...(password ? { password, resetToken: null, resetTokenExpiresAt: null } : {}),
            },
            select: teamSelect,
        })
        if (changes.logo && team.logo) await removeTeamImages([team.logo])
        return formatTeam(updated)
    } catch (error) {
        if (isConstraint(error, 'P2002')) throw new HttpError(StatusCode.CONFLICT, 'Nama tim sudah digunakan.')
        if (isConstraint(error, 'P2025')) throw new HttpError(StatusCode.CONFLICT, 'Profil telah berubah. Muat ulang dan coba lagi.')
        throw error
    }
}

export async function updateTeamByStaff(
    uid: string,
    changes: { name?: string; email?: string; communityName?: string },
) {
    const { name, email, communityName } = changes

    return prisma.$transaction(async (tx) => {
        const team = await tx.team.findUnique({ where: { uid }, select: { email: true } })
        if (!team) throw new HttpError(StatusCode.NOT_FOUND, 'Tim tidak ditemukan.')

        const emailChanged = email !== undefined && email !== team.email
        if (emailChanged && await tx.user.findUnique({ where: { email }, select: { uid: true } })) {
            throw new HttpError(StatusCode.CONFLICT, 'Email sudah digunakan.')
        }

        const community = communityName === undefined ? undefined : await tx.community.upsert({
            where: { name: communityName },
            create: { name: communityName },
            update: {},
            select: { uid: true, name: true },
        })
        const updated = await tx.team.update({
            where: { uid },
            data: {
                name,
                email,
                school: community?.name,
                communityId: community?.uid,
                ...(emailChanged ? { resetToken: null, resetTokenExpiresAt: null } : {}),
            },
            select: teamSelect,
        })
        return formatTeam(updated)
    }, { isolationLevel: 'Serializable' }).catch((error: unknown) => {
        if (isConstraint(error, 'P2002')) throw new HttpError(StatusCode.CONFLICT, 'Nama tim atau email sudah digunakan.')
        throw error
    })
}

export async function updateParticipantByStaff(
    teamId: string,
    participantId: string,
    changes: { name?: string; phone?: string | null; twibbon?: string | null },
) {
    try {
        return await prisma.participant.update({
            where: { uid: participantId, teamId },
            data: changes,
        })
    } catch (error) {
        if (isConstraint(error, 'P2025')) throw new HttpError(StatusCode.NOT_FOUND, 'Peserta tidak ditemukan pada tim ini.')
        throw error
    }
}

export const getAllCommunityService = () => prisma.community.findMany({
    select: { uid: true, name: true },
    orderBy: [{ name: 'asc' }, { uid: 'asc' }],
})

export async function getCommunityRankService(tournamentId?: string) {
    const publishedTeams: Prisma.TeamWhereInput = { registrations: { some: { status: 'APPROVED', tournamentId } } }
    const communities = await prisma.community.findMany({
        where: { teams: { some: publishedTeams } },
        select: {
            uid: true,
            name: true,
            teams: {
                where: publishedTeams,
                orderBy: [{ name: 'asc' }, { uid: 'asc' }],
                select: {
                    ...publicTeamSelect,
                    groupTeams: { where: { group: { tournamentId } }, select: { point: true } },
                },
            },
        },
    })
    const standings = communities.map(({ teams, ...community }) => ({
        ...community,
        team: teams.map(({ groupTeams: _points, ...team }) => team),
        comPoint: teams.reduce((total, team) => total + team.groupTeams.reduce((sum, group) => sum + (group.point ?? 0), 0), 0),
    }))
    standings.sort((left, right) => right.comPoint - left.comPoint || left.name.localeCompare(right.name) || left.uid.localeCompare(right.uid))
    return { total: standings.length, communities: standings.map((community, index) => ({ ...community, rank: index + 1 })) }
}

export async function getTeamDashboardService(uid: string) {
    const team = await findTeam(uid)
    const tournamentId = team.registrations[0]?.tournamentId
    const groupMembership = team.groupTeams[0]
    const [standings, group, matches] = await Promise.all([
        getCommunityRankService(tournamentId),
        groupMembership ? prisma.group.findUnique({
            where: { uid: groupMembership.groupId },
            select: { uid: true, name: true, teams: { where: { team: { category: team.category } } } },
        }) : null,
        prisma.match.findMany({
            where: {
                status: 'FINISHED',
                teamAId: { not: null },
                teamBId: { not: null },
                OR: [{ teamAId: uid }, { teamBId: uid }],
            },
            orderBy: [{ updatedAt: 'desc' }, { uid: 'asc' }],
            include: matchInclude,
        }),
    ])
    const rankedTeams = group?.teams.sort((left, right) => (
        (right.point ?? 0) - (left.point ?? 0)
        || (team.category === 'SOCCER'
            ? (right.golDifferent ?? 0) - (left.golDifferent ?? 0) || (right.golScore ?? 0) - (left.golScore ?? 0)
            : (right.knockoutDifferent ?? 0) - (left.knockoutDifferent ?? 0) || (right.knockoutScore ?? 0) - (left.knockoutScore ?? 0))
        || (left.seed ?? 0) - (right.seed ?? 0) || left.uid.localeCompare(right.uid)
    ))
    const teamPosition = rankedTeams?.findIndex(({ teamId }) => teamId === uid) ?? -1
    const groupStanding = group && teamPosition >= 0 ? { groupId: group.uid, groupName: group.name, groupRank: teamPosition + 1 } : null
    const communityStanding = standings.communities.find((community) => community.uid === team.communityId) ?? null
    const stats = { matchWins: 0, matchLoses: 0, totalGolScore: 0, totalGolConceded: 0 }
    for (const match of matches) {
        if (match.winnerId === uid) stats.matchWins++
        else if (match.winnerId) stats.matchLoses++
        for (const score of match.Score) {
            if (score.teamId === uid) stats.totalGolScore += score.golScore ?? 0
            else stats.totalGolConceded += score.golScore ?? 0
        }
    }
    const matchHistory = matches.slice(0, 5).map(presentMatch)
    return { team: formatTeam(team), communityStanding, groupStanding, stats, matchHistory }
}

export async function updateStatusRegistrationService(identifier: string, status: RegistrationStatus) {
    const { registration, approval } = await prisma.$transaction(async (tx) => {
        let [locked] = await tx.$queryRaw<{ uid: string }[]>`SELECT uid FROM Registration WHERE uid = ${identifier} FOR UPDATE`
        if (!locked) {
            const matchesByTeam = await tx.$queryRaw<{ uid: string }[]>`SELECT uid FROM Registration WHERE teamId = ${identifier} ORDER BY registeredAt DESC, uid ASC LIMIT 1 FOR UPDATE`
            locked = matchesByTeam[0]
        }
        if (!locked) throw new HttpError(StatusCode.NOT_FOUND, 'Pendaftaran tidak ditemukan.')
        const prev = await tx.registration.findUniqueOrThrow({
            where: { uid: locked.uid },
            include: { team: { select: { email: true, name: true } }, attendance: true },
        })
        if (prev.attendance?.isPresent && status !== 'APPROVED') {
            throw new HttpError(StatusCode.CONFLICT, 'Status tidak dapat diubah setelah tim check-in.')
        }
        const mustIssueQR = status === 'APPROVED' && !prev.qrToken
        if (prev.status === status && !mustIssueQR) {
            const current = await tx.registration.findUniqueOrThrow({ where: { uid: prev.uid }, select: registrationSelect })
            return { registration: current, approval: null }
        }

        const qrToken = mustIssueQR ? randomBytes(32).toString('hex') : prev.qrToken
        const verifiedAt = status === 'APPROVED' ? prev.verifiedAt ?? new Date() : null
        const registration = await tx.registration.update({
            where: { uid: prev.uid },
            data: {
                status,
                qrToken: status === 'APPROVED' ? qrToken : null,
                qrUrl: status === 'APPROVED' ? `/api/teams/files/qr/${prev.uid}` : null,
                verifiedAt,
            },
            select: registrationSelect,
        })
        const approval = mustIssueQR && qrToken && verifiedAt ? { ...prev.team, qrToken, verifiedAt } : null
        return { registration, approval }
    })
    if (approval) {
        try {
            await sendQrImage(approval.email, approval.qrToken, approval.name, approval.verifiedAt.toISOString())
        } catch {
            console.error('Notifikasi persetujuan pendaftaran gagal dikirim.')
        }
    }
    return formatRegistration(registration)
}

export async function createAttendeanceService(token: string, staffId: string) {
    return await prisma.$transaction(async (tx) => {
        const [registration] = await tx.$queryRaw<{ uid: string; qrToken: string }[]>`SELECT uid, qrToken FROM Registration WHERE qrToken = ${token} AND status = 'APPROVED' FOR UPDATE`
        if (!registration || registration.qrToken !== token) {
            throw new HttpError(StatusCode.NOT_FOUND, 'Kode QR pendaftaran tidak valid.')
        }
        const existing = await tx.attendance.findUnique({ where: { registrationId: registration.uid } })
        if (existing?.isPresent) return existing
        const scan = { scannedBy: staffId, isPresent: true, scannedAt: new Date() }
        return existing
            ? tx.attendance.update({ where: { registrationId: registration.uid }, data: scan })
            : tx.attendance.create({ data: { registrationId: registration.uid, ...scan } })
    })
}

export async function deleteTeamService(uid: string) {
    await prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ uid: string }[]>`SELECT uid FROM Team WHERE uid = ${uid} FOR UPDATE`
        if (!locked) throw new HttpError(StatusCode.NOT_FOUND, 'Tim tidak ditemukan.')
        await tx.$queryRaw`SELECT uid FROM Registration WHERE teamId = ${uid} FOR UPDATE`
        const team = await tx.team.findUniqueOrThrow({
            where: { uid },
            select: { logo: true, participants: true, registrations: { select: registrationSelect } },
        })
        if (team.registrations.some((reg) => reg.attendance?.isPresent)) {
            throw new HttpError(StatusCode.CONFLICT, 'Tim sudah check-in dan tidak dapat dihapus.')
        }
        const [match, group] = await Promise.all([
            tx.match.findFirst({ where: { OR: [{ teamAId: uid }, { teamBId: uid }, { winnerId: uid }] }, select: { uid: true } }),
            tx.groupTeam.findFirst({ where: { teamId: uid }, select: { uid: true } }),
        ])
        if (match || group) throw new HttpError(StatusCode.CONFLICT, 'Tim sudah terhubung dengan pertandingan atau grup.')
        await tx.attendance.deleteMany({ where: { registration: { teamId: uid } } })
        await tx.registration.deleteMany({ where: { teamId: uid } })
        await tx.participant.deleteMany({ where: { teamId: uid } })
        await tx.team.delete({ where: { uid } })
        return [team.logo, ...team.registrations.map((reg) => reg.invoice),
            ...team.participants.flatMap((participant) => [participant.image, participant.identityCardImage])]
    }).then(removeTeamImages).catch((error: unknown) => {
        if (isConstraint(error, 'P2003')) throw new HttpError(StatusCode.CONFLICT, 'Tim masih terhubung dengan data turnamen.')
        throw error
    })
}

export async function hasPrivateTeamImage(kind: 'invoice' | 'participant' | 'id-card', url: string, teamId?: string) {
    if (kind === 'invoice') {
        return Boolean(await prisma.registration.findFirst({ where: { invoice: url, teamId }, select: { uid: true } }))
    }
    const field = kind === 'participant' ? 'image' : 'identityCardImage'
    return Boolean(await prisma.participant.findFirst({ where: { [field]: url, teamId }, select: { uid: true } }))
}

export async function getStoredQrToken(registrationId: string, teamId?: string) {
    return (await prisma.registration.findFirst({
        where: { uid: registrationId, teamId, status: 'APPROVED' },
        select: { qrToken: true },
    }))?.qrToken
}