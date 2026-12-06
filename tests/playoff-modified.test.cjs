const assert = require('node:assert/strict')
const { test } = require('node:test')
require('ts-node/register/transpile-only')
const { advancePlayoff, generatePlayoff } = require('../src/service/playoff.service.ts')
const { getTournamentResults, isLegacyGrandFinalReset } = require('../src/service/tournament-results.service.ts')

function fixture(stageType = 'SINGLE_STAGE', groups = []) {
    const brackets = []
    const matches = []
    const teams = []
    const tournament = {
        uid: 'tournament', stageType, playoffType: 'DOUBLE_ELIM', groups,
        settings: { upperBestOf: 3, lowerBestOf: 7, grandFinalBestOf: 5 },
    }

    const tx = {
        tournament: { findUniqueOrThrow: async () => tournament },
        bracket: {
            count: async () => brackets.length,
            create: async ({ data }) => {
                const bracket = { uid: 'stage-' + brackets.length, ...data }
                brackets.push(bracket)
                return bracket
            },
        },
        registration: { findMany: async () => teams.map((team) => ({ team })) },
        match: {
            createMany: async ({ data }) => {
                for (const match of data) {
                    matches.push({
                        teamAId: null, teamBId: null, winnerId: null,
                        nextMatchWinId: null, nextMatchLoseId: null, ...match,
                        bracket: brackets.find(({ uid }) => uid === match.bracketId),
                    })
                }
            },
            findMany: async ({ where }) => matches.filter((match) => {
                if (where.groupId !== undefined) return Boolean(match.groupId)
                return match.category === where.category && !isLegacyGrandFinalReset(match.bracket)
            }).map((match) => ({ ...match })),
            update: async ({ where, data }) => {
                const match = matches.find(({ uid }) => uid === where.uid)
                assert.ok(match)
                return Object.assign(match, data)
            },
        },
    }
    return { tx, teams, matches, brackets, tournament }
}

function entry(category, index) {
    const id = category.toLowerCase() + '-' + index
    return { uid: id, name: id, category }
}

function isGrandFinal(match) {
    return match.bracket?.type === 'GRAND_FINAL'
}

test('both categories finish after one Grand Final, including wins from the lower bracket', async () => {
    for (const count of [2, 3, 4, 5, 8, 9, 16, 32]) {
        const { tx, teams, matches, brackets, tournament } = fixture()
        const categories = ['SOCCER', 'SUMO']
        for (const category of categories) {
            teams.push(...Array.from({ length: count }, (_, index) => entry(category, index)))
        }
        await generatePlayoff(tx, tournament.uid)
        await generatePlayoff(tx, tournament.uid)
        assert.equal(brackets.filter(({ type }) => type === 'GRAND_FINAL').length, 2)
        assert.equal(matches.length, categories.length * (2 * (2 ** Math.ceil(Math.log2(count))) - 2))

        for (const category of categories) {
            const games = matches.filter((match) => match.category === category)
            const final = games.find(isGrandFinal)
            assert.equal(games.filter(isGrandFinal).length, 1)
            assert.equal(final.bracket.round, 1)
            assert.equal(final.bestOf, 5)
            assert.equal(final.nextMatchWinId, null)
            assert.equal(final.nextMatchLoseId, null)
            assert.ok(games.filter(({ bracket }) => bracket.type === 'LOWER').every(({ bestOf }) => bestOf === 7))

            const losses = new Map()
            while (true) {
                const match = games.find(({ status }) => status === 'SCHEDULED')
                if (!match) break
                assert.ok(match.teamAId && match.teamBId && match.teamAId !== match.teamBId)
                const lowerWins = isGrandFinal(match)
                const winnerId = lowerWins ? match.teamBId : match.teamAId
                const loserId = lowerWins ? match.teamAId : match.teamBId
                losses.set(loserId, (losses.get(loserId) ?? 0) + 1)
                await tx.match.update({ where: { uid: match.uid }, data: { status: 'FINISHED', winnerId } })
                await advancePlayoff(tx, tournament.uid, category)
            }

            assert.equal(final.status, 'FINISHED')
            assert.equal(final.winnerId, final.teamBId)
            assert.ok(games.every(({ status }) => status === 'FINISHED' || status === 'CANCELLED'))
            for (const { uid } of teams.filter((team) => team.category === category)) {
                assert.equal(losses.get(uid), [final.teamAId, final.teamBId].includes(uid) ? 1 : 2)
            }
        }

        const finalResults = getTournamentResults({
            ...tournament, registrations: teams.map((team) => ({ team })),
        }, matches.map((match) => ({
            ...match, teamA: teams.find(({ uid }) => uid === match.teamAId) ?? null,
            teamB: teams.find(({ uid }) => uid === match.teamBId) ?? null,
        })), [])

        assert.equal(finalResults.competitionStatus, 'FINISHED')
        for (const result of finalResults.categoryResults) {
            const final = matches.find(({ uid }) => uid === result.finalMatchId)
            assert.equal(result.champion.uid, final.teamBId)
            assert.equal(result.runnerUp.uid, final.teamAId)
            assert.equal(result.decidedByLegacyReset, false)
        }
    }
})

test('live tournament remains open and completed legacy placement follows its actual result', () => {
    const upper = entry('SUMO', 1)
    const lower = entry('SUMO', 2)
    const soccer = [entry('SOCCER', 1), entry('SOCCER', 2)]
    const tournament = {
        stageType: 'DOUBLE_STAGE', playoffType: 'DOUBLE_ELIM', groups: [],
        registrations: [upper, lower, ...soccer].map((team) => ({ team })),
    }
    const grandFinal = {
        uid: 'grand-final', category: 'SUMO', bracket: { type: 'GRAND_FINAL', round: 1 },
        status: 'FINISHED', teamA: upper, teamB: lower, winnerId: lower.uid,
    }
    const historicalReset = {
        ...grandFinal, uid: 'historical-reset', bracket: { type: 'GRAND_FINAL', round: 2 }, winnerId: upper.uid,
    }
    const results = getTournamentResults(tournament, [grandFinal], [historicalReset])
    assert.equal(results.competitionStatus, 'ONGOING')
    assert.equal(isLegacyGrandFinalReset(historicalReset.bracket), true)
    assert.deepEqual(results.categoryResults.find(({ category }) => category === 'SUMO'), {
        category: 'SUMO', status: 'FINISHED', finalMatchId: grandFinal.uid, champion: upper, runnerUp: lower,
        decidedByLegacyReset: true,
    })
    assert.equal(results.categoryResults.find(({ category }) => category === 'SOCCER').status, 'PENDING')
})

