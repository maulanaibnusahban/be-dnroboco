import { CompetitionCategory } from '@prisma/client'
import type { BracketType, PlayoffType, TournamentStageType } from '@prisma/client'
import type { presentMatch } from './match.service'

type CompetitionStatus = 'PENDING' | 'ONGOING' | 'FINISHED'
type ResultMatch = ReturnType<typeof presentMatch>
type TournamentFormat = {
    stageType: TournamentStageType
    playoffType: PlayoffType | null
    registrations: { team: { category: CompetitionCategory } }[]
    groups: { teams: { team: { category: CompetitionCategory } }[] }[]
}

export function isLegacyGrandFinalReset(bracket: { type: BracketType; round: number } | null) {
    return bracket?.type === 'GRAND_FINAL' && bracket.round > 1
}

function hasStarted(match: ResultMatch) {
    return match.status === 'ONGOING' || (match.status === 'FINISHED' && Boolean(match.teamA && match.teamB))
}

export function getTournamentResults(tournament: TournamentFormat, matches: ResultMatch[], archivedResetMatches: ResultMatch[]) {
    const categoryResults = Object.values(CompetitionCategory).flatMap((category) => {
        const categoryMatches = matches.filter((match) => match.category === category)
        const entries = tournament.registrations.filter(({ team }) => team.category === category).length
        if (entries < 2 && !categoryMatches.length) return []

        const grandFinal = tournament.playoffType === 'DOUBLE_ELIM'
            ? categoryMatches.find((match) => match.bracket?.type === 'GRAND_FINAL')
            : categoryMatches.filter((match) => match.bracket?.type === 'UPPER')
                .sort((a, b) => (b.bracket?.round ?? 0) - (a.bracket?.round ?? 0))[0]

        const legacyReset = archivedResetMatches.find((match) =>
            match.category === category && match.status === 'FINISHED' && match.winnerId,
        )
        const decidingMatch = legacyReset ?? grandFinal
        const hasResult = decidingMatch?.status === 'FINISHED' && Boolean(decidingMatch.winnerId)
        const champion = hasResult
            ? [decidingMatch.teamA, decidingMatch.teamB].find((team) => team?.uid === decidingMatch.winnerId) ?? null
            : null
        const runnerUp = champion && decidingMatch
            ? [decidingMatch.teamA, decidingMatch.teamB].find((team) => team && team.uid !== champion.uid) ?? null
            : null

        const expectedGroupMatches = tournament.groups.reduce((total, group) => {
            const teams = group.teams.filter(({ team }) => team.category === category).length
            return total + teams * (teams - 1) / 2
        }, 0)
        const groupCompleted = expectedGroupMatches > 0
            && categoryMatches.length === expectedGroupMatches
            && categoryMatches.every((match) => match.status === 'FINISHED')
        const completed = tournament.stageType === 'GROUP_STAGE' ? groupCompleted : Boolean(champion)
        const status: CompetitionStatus = completed ? 'FINISHED' : categoryMatches.some(hasStarted) ? 'ONGOING' : 'PENDING'

        return [{ category, status, champion, runnerUp, finalMatchId: grandFinal?.uid ?? null,
            decidedByLegacyReset: Boolean(legacyReset) }]
    })

    const competitionStatus: CompetitionStatus = categoryResults.length && categoryResults.every(({ status }) => status === 'FINISHED')
        ? 'FINISHED'
        : categoryResults.some(({ status }) => status !== 'PENDING') ? 'ONGOING' : 'PENDING'

    return { competitionStatus, categoryResults }
}

