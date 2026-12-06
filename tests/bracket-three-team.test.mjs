import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { fixtureDates, matchOperations, requireFixtureDatabase } from './fixture-match-operations.mjs'

const origin = new URL(process.env.QA_API_URL || process.env.BASE_URL || 'http://127.0.0.1:3001')

async function api(path, { method = 'GET', token, body, expected = 200 } = {}) {
    const headers = {}
    if (token) headers.Authorization = 'Bearer ' + token
    if (body) headers['Content-Type'] = 'application/json'
    const response = await fetch(new URL(path, origin), {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
    })
    const result = await response.json()
    assert.equal(response.status, expected, method + ' ' + path + ' ' + result.message)
    return result.data
}

function grandFinal(matches, category) {
    const finals = matches.filter((match) => match.bracket?.type === 'GRAND_FINAL' && match.category === category)
    assert.equal(finals.length, 1)
    assert.equal(finals[0].bracket.round, 1)
    assert.equal(finals[0].nextMatchWinId, null)
    assert.equal(finals[0].nextMatchLoseId, null)
    return finals[0]
}

async function playFixture(categories, size) {
    requireFixtureDatabase(origin)
    const prisma = new PrismaClient()
    try {
        const tag = randomBytes(5).toString('hex')
        const email = process.env.DEV_ADMIN_EMAIL
        const password = process.env.DEV_ADMIN_PASSWORD
        assert.ok(email && password, 'Seed a development administrator.')
        const { token: admin } = await api('/api/auth/user/login', { method: 'POST', body: { email, password } })
        const tournament = await api('/api/tournament/create', { method: 'POST', token: admin, expected: 201, body: { data: {
            name: 'QA Elimination ' + tag,
            slug: 'qa-elimination-' + tag,
            ...fixtureDates(),
            stageType: 'SINGLE_STAGE',
            playoffType: 'DOUBLE_ELIM',
        } } })
        await api('/api/tournament/' + tournament.uid + '/settings/update', {
            method: 'PUT', token: admin, body: { data: { upperBestOf: 1, lowerBestOf: 1, grandFinalBestOf: 1 } },
        })
        const operations = await matchOperations({ api, prisma, admin, tournament, tag, categories })

        for (const category of categories) {
            for (let seed = 1; seed <= size; seed++) {
                const { team } = await api('/api/teams/create-by-admin', { method: 'POST', token: admin, expected: 201, body: {
                    name: 'QA Bracket ' + tag + ' ' + category + ' ' + seed,
                    email: 'qa-bracket-' + tag + '-' + category.toLowerCase() + '-' + seed + '@example.test',
                    communityName: 'QA Elimination ' + tag,
                    category,
                    tournamentId: tournament.uid,
                    password: 'Qa!1' + tag,
                    participantsName: ['Peserta Uji'],
                    participantsRoleInTeam: ['LEADER'],
                } })
                await api('/api/teams/update/' + team.registrations[0].uid + '/status', {
                    method: 'PUT', token: admin, body: { status: 'APPROVED' },
                })
            }
        }

        const createPath = '/api/matches/create/' + tournament.uid
        const initial = await api(createPath, { method: 'POST', token: admin })
        assert.equal(initial.length, 6 * categories.length)
        assert.deepEqual((await api(createPath, { method: 'POST', token: admin })).map(({ uid }) => uid).sort(),
            initial.map(({ uid }) => uid).sort())
        const detail = () => api('/api/tournament/get/' + tournament.slug)
        const finalists = new Map()

        for (const category of categories) {
            const opening = initial.filter((match) => match.category === category && match.bracket?.type === 'UPPER' && match.bracket.round === 1)
            const scheduledOpening = opening.filter(({ status }) => status === 'SCHEDULED')
            assert.equal(scheduledOpening.length, size === 3 ? 1 : 2)
            if (size === 3) {
                const bye = opening.find(({ status }) => status === 'FINISHED')
                assert.ok(bye.winnerId && !(bye.teamAId && bye.teamBId))
                assert.ok(![scheduledOpening[0].teamAId, scheduledOpening[0].teamBId].includes(bye.winnerId))
            }
            assert.equal(grandFinal(initial, category).status, 'PENDING')

            const losses = new Map()
            const competitiveTeams = new Set()
            let snapshot = await detail()
            let scheduled = snapshot.matches.find((match) => match.category === category && match.status === 'SCHEDULED')
            while (scheduled) {
                const match = scheduled
                competitiveTeams.add(match.teamAId)
                competitiveTeams.add(match.teamBId)
                const final = match.bracket.type === 'GRAND_FINAL'
                const winnerId = final ? match.teamBId : match.teamAId
                const loserId = final ? match.teamAId : match.teamBId
                if (final) {
                    assert.equal(losses.get(winnerId), 1, 'The loser-bracket finalist entered with one loss.')
                    assert.equal(losses.get(loserId) ?? 0, 0, 'The upper-bracket finalist entered undefeated.')
                    assert.equal([...competitiveTeams].filter((id) => ![match.teamAId, match.teamBId].includes(id)
                        && losses.get(id) === 2).length, size - 2, 'Every other team is already out after two losses.')
                    finalists.set(category, { champion: winnerId, runnerUp: loserId, finalMatchId: match.uid })
                }
                const outsideTeamId = competitiveTeams.size === 2
                    ? opening.flatMap(({ teamAId, teamBId }) => [teamAId, teamBId])
                        .find((id) => id && !competitiveTeams.has(id))
                    : undefined
                await operations.play(match, winnerId, outsideTeamId)
                losses.set(loserId, (losses.get(loserId) ?? 0) + 1)
                snapshot = await detail()
                scheduled = snapshot.matches.find((candidate) => candidate.category === category && candidate.status === 'SCHEDULED')
            }

            assert.equal(snapshot.matches.filter((match) => match.category === category
                && match.teamAId && match.teamBId && match.status === 'FINISHED').length, 2 * size - 2)
            assert.equal(grandFinal(snapshot.matches, category).winnerId, finalists.get(category).champion)
        }

        const results = await detail()
        assert.equal(results.competitionStatus, 'FINISHED')
        assert.equal(results.categoryResults.length, categories.length)
        assert.deepEqual(results.archivedResetMatches, [])
        for (const category of categories) {
            const result = results.categoryResults.find((candidate) => candidate.category === category)
            const expected = finalists.get(category)
            assert.equal(result.status, 'FINISHED')
            assert.equal(result.champion.uid, expected.champion)
            assert.equal(result.runnerUp.uid, expected.runnerUp)
            assert.equal(result.finalMatchId, expected.finalMatchId)
            assert.equal(result.decidedByLegacyReset, false)
        }
        assert.equal(await prisma.match.count({ where: { tournamentId: tournament.uid } }), 6 * categories.length)
    } finally {
        await prisma.$disconnect()
    }
}

test('three-team elimination resolves byes and the lower finalist wins the only final', async () => {
    await playFixture(['SOCCER'], 3)
})

test('four teams per category progress through both brackets to one final in each category', async () => {
    await playFixture(['SOCCER', 'SUMO'], 4)
})

