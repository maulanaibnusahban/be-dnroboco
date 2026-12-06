import { randomUUID } from 'node:crypto'
import { BracketType, CompetitionCategory, MatchStatus, Prisma, Setting } from '@prisma/client'
import { groupInclude } from './group.service'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'

type GraphMatch = Prisma.MatchUncheckedCreateInput & {
    uid: string
    bracketId: string
    category: CompetitionCategory
}

function seedOrder(size: number) {
    let order = [1, 2]
    for (let width = 4; width <= size; width *= 2) {
        order = order.flatMap((seed) => [seed, width + 1 - seed])
    }
    return order
}

function link(source: GraphMatch, target: GraphMatch, outcome: 'win' | 'lose', slotIsB: boolean) {
    if (outcome === 'win') {
        source.nextMatchWinId = target.uid
        source.nextMatchWinSlotIsB = slotIsB
    } else {
        source.nextMatchLoseId = target.uid
        source.nextMatchLoseSlotIsB = slotIsB
    }
}

async function categoryBracket(tx: Prisma.TransactionClient, input: {
    tournamentId: string
    category: CompetitionCategory
    teams: string[]
    doubleElimination: boolean
    settings: Setting | null
}) {
    const { tournamentId, category, teams, doubleElimination, settings } = input
    const rounds = Math.ceil(Math.log2(teams.length))
    const size = 2 ** rounds
    const createRound = async (type: BracketType, round: number, count: number, bestOf: number) => {
        const label = category + ' ' + (type === 'GRAND_FINAL' ? 'Grand Final' : type === 'UPPER' ? 'Upper' : 'Lower') + ' ' + round
        const bracket = await tx.bracket.create({
            data: { tournamentId, type, category, round, name: label },
        })
        return Array.from({ length: count }, (_, index): GraphMatch => ({
            uid: randomUUID(),
            tournamentId,
            bracketId: bracket.uid,
            category,
            bestOf,
            roundLabel: label + ' · ' + (index + 1),
            status: 'PENDING',
        }))
    }
    const upper: GraphMatch[][] = []
    for (let round = 0; round < rounds; round++) {
        upper.push(await createRound('UPPER', round + 1, size / 2 ** (round + 1), settings?.upperBestOf ?? 3))
    }
    const seeds = seedOrder(size).map((seed) => teams[seed - 1] ?? null)
    upper[0].forEach((match, index) => {
        match.teamAId = seeds[2 * index]
        match.teamBId = seeds[2 * index + 1]
    })
    for (let round = 0; round < rounds - 1; round++) {
        upper[round].forEach((match, index) => link(match, upper[round + 1][Math.floor(index / 2)], 'win', index % 2 === 1))
    }

    const lower: GraphMatch[][] = []
    const finals: GraphMatch[] = []
    if (doubleElimination) {
        for (let round = 0; round < 2 * (rounds - 1); round++) {
            lower.push(await createRound('LOWER', round + 1, size / 2 ** (Math.floor(round / 2) + 2), settings?.lowerBestOf ?? 3))
        }
        const [final] = await createRound('GRAND_FINAL', 1, 1, settings?.grandFinalBestOf ?? 5)
        finals.push(final)
        const upperWinner = upper[rounds - 1][0]
        link(upperWinner, final, 'win', false)
        if (rounds === 1) {
            link(upperWinner, final, 'lose', true)
        } else {
            upper[0].forEach((match, index) => link(match, lower[0][Math.floor(index / 2)], 'lose', index % 2 === 1))
            for (let round = 1; round < rounds; round++) {
                const joiningRound = lower[2 * round - 1]
                const previous = lower[2 * round - 2]
                previous.forEach((match, index) => link(match, joiningRound[index], 'win', false))
                upper[round].forEach((match, index) => link(match, joiningRound[joiningRound.length > 1 ? index ^ 1 : index], 'lose', true))
                const mergeRound = lower[2 * round]
                if (mergeRound) {
                    joiningRound.forEach((match, index) => link(match, mergeRound[Math.floor(index / 2)], 'win', index % 2 === 1))
                }
            }
            link(lower[lower.length - 1][0], final, 'win', true)
        }
    }
    await tx.match.createMany({ data: [...upper.flat(), ...lower.flat(), ...finals] })
    await advancePlayoff(tx, tournamentId, category)
}

export async function generatePlayoff(tx: Prisma.TransactionClient, tournamentId: string) {
    const tournament = await tx.tournament.findUniqueOrThrow({
        where: { uid: tournamentId },
        include: { settings: true, groups: { include: groupInclude, orderBy: { name: 'asc' } } },
    })
    if (tournament.stageType === 'GROUP_STAGE') {
        throw new HttpError(StatusCode.CONFLICT, 'Turnamen ini hanya memakai babak grup.')
    }
    if (await tx.bracket.count({ where: { tournamentId } })) return

    let rankedTeams: { uid: string; category: CompetitionCategory }[]
    if (tournament.stageType === 'DOUBLE_STAGE') {
        if (!tournament.groups.length) throw new HttpError(StatusCode.CONFLICT, 'Buat grup sebelum membuat playoff.')
        const matches = await tx.match.findMany({
            where: { tournamentId, groupId: { not: null } },
            select: { status: true, groupId: true },
        })
        for (const group of tournament.groups) {
            const expected = group.teams.length * (group.teams.length - 1) / 2
            const games = matches.filter(({ groupId }) => groupId === group.uid)
            if (games.length !== expected || games.some(({ status }) => status !== 'FINISHED')) {
                throw new HttpError(StatusCode.CONFLICT, 'Selesaikan semua pertandingan grup sebelum membuat playoff.')
            }
        }
        const qualifiers = tournament.groups.map(({ teams }) => teams.slice(0, 2).map(({ team }) => team))
        rankedTeams = [...qualifiers.flatMap((teams) => teams.slice(0, 1)), ...qualifiers.flatMap((teams) => teams.slice(1))]
    } else {
        const registrations = await tx.registration.findMany({
            where: { tournamentId, status: 'APPROVED' },
            orderBy: [{ registeredAt: 'asc' }, { uid: 'asc' }],
            select: { team: { select: { uid: true, category: true } } },
        })
        rankedTeams = registrations.map(({ team }) => team)
    }

    let generated = false
    for (const category of Object.values(CompetitionCategory)) {
        const teams = [...new Set(rankedTeams.filter((team) => team.category === category).map(({ uid }) => uid))]
        if (teams.length < 2) continue
        await categoryBracket(tx, { tournamentId, category, teams, doubleElimination: tournament.playoffType === 'DOUBLE_ELIM', settings: tournament.settings })
        generated = true
    }
    if (!generated) throw new HttpError(StatusCode.CONFLICT, 'Playoff membutuhkan minimal dua tim pada satu kategori.')
}

export async function advancePlayoff(tx: Prisma.TransactionClient, tournamentId: string, category: CompetitionCategory) {
    const matches = await tx.match.findMany({
        where: {
            tournamentId, category,
            bracket: { is: { NOT: { type: 'GRAND_FINAL', round: { gt: 1 } } } },
        },
    })
    type Node = typeof matches[number]
    type Edge = { from: Node; loser: boolean; slotIsB: boolean }
    const incoming = new Map<string, Edge[]>()
    for (const match of matches) {
        for (const loser of [false, true]) {
            const target = loser ? match.nextMatchLoseId : match.nextMatchWinId
            if (!target) continue
            const edges = incoming.get(target) ?? []
            edges.push({ from: match, loser, slotIsB: loser ? match.nextMatchLoseSlotIsB : match.nextMatchWinSlotIsB })
            incoming.set(target, edges)
        }
    }

    // A finished source can resolve a bye or unlock another match in this same transaction.
    let changed: boolean
    do {
        changed = false
        for (const match of matches) {
            if (match.status !== 'PENDING') continue
            const edges = incoming.get(match.uid) ?? []
            if (edges.some(({ from }) => from.status !== 'FINISHED' && from.status !== 'CANCELLED')) continue

            let teamAId = match.teamAId
            let teamBId = match.teamBId
            for (const { from, loser, slotIsB } of edges) {
                const winner = from.winnerId
                const teamId = loser ? winner && (winner === from.teamAId ? from.teamBId : from.teamAId) : winner
                if (slotIsB) teamBId = teamId
                else teamAId = teamId
            }
            const onlyOneTeam = Boolean(teamAId) !== Boolean(teamBId)
            const status: MatchStatus = teamAId && teamBId ? 'SCHEDULED' : onlyOneTeam ? 'FINISHED' : 'CANCELLED'
            const winnerId = onlyOneTeam ? teamAId ?? teamBId : null
            await tx.match.update({ where: { uid: match.uid }, data: { teamAId, teamBId, status, winnerId } })
            Object.assign(match, { teamAId, teamBId, status, winnerId })
            changed = true
        }
    } while (changed)
}
