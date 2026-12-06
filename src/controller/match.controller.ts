import { Request, Response } from 'express'
import { MatchStatus } from '@prisma/client'
import { z } from 'zod'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'
import {
    controlSoccerPeriod, createMatches, finishRound, getMatches, matchDetail, matchListOptions, recordScore, setMatchSchedule, startRound,
} from '../service/match.service'

const listQuery = z.object({
    tournamentId: z.string().min(1).optional(),
    category: z.enum(['SOCCER', 'SUMO']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const createMatchController = async (req: Request<{ tourId?: string }>, res: Response) => {
    const tournamentId = z.string().min(1).parse(req.params.tourId ?? req.body?.tourId)
    sendResponse(res, StatusCode.SUCCESS, 'Jadwal pertandingan tersedia.', await createMatches(tournamentId))
}

export const createPlayoffController = async (req: Request<{ tourId: string }>, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Jadwal playoff tersedia.', await createMatches(req.params.tourId, true))
}

export const getMatchController = async (req: Request, res: Response) => {
    const tournamentId = z.string().min(1).parse(req.body?.tourId)
    const category = z.enum(['SOCCER', 'SUMO']).optional().parse(req.body?.category)
    sendResponse(res, StatusCode.SUCCESS, 'Daftar pertandingan.', await getMatches({ tournamentId, category }))
}

export const listMatchController = (status: MatchStatus[], teamOnly = false) => async (req: Request, res: Response) => {
    const { page, limit, ...filters } = listQuery.parse(req.query)
    const take = limit ?? 30
    const pagination = page || limit ? { take, skip: ((page ?? 1) - 1) * take } : undefined
    const teamId = teamOnly ? req.user!.uid : undefined
    const matches = await getMatches(matchListOptions({ ...filters, teamId, status }), pagination)
    sendResponse(res, StatusCode.SUCCESS, 'Daftar pertandingan.', matches)
}

export const getMatchRoundController = async (req: Request<{ matchId: string }>, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Detail pertandingan.', await matchDetail(req.params.matchId))
}

export const setMatchScheduleController = async (req: Request<{ matchId: string }>, res: Response) => {
    const scheduledAt = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).parse(req.body?.scheduledAt)
    sendResponse(res, StatusCode.SUCCESS, 'Jadwal pertandingan diperbarui.', await setMatchSchedule(req.params.matchId, scheduledAt, req.user!.uid))
}

export const createMatchRoundController = async (req: Request<{ tourId: string; matchId: string }>, res: Response) => {
    const round = await startRound(req.params.matchId, req.params.tourId, req.user!)
    sendResponse(res, StatusCode.SUCCESS, 'Ronde pertandingan dimulai.', round)
}

const scoreInput = z.object({
    teamId: z.string().min(1),
    type: z.enum(['GOAL', 'KNOCKOUT', 'PENALTY', 'FOUL', 'YELLOW_CARD', 'RED_CARD']),
    value: z.number().int().min(1).max(20),
    minute: z.number().int().min(0).max(60),
    roundId: z.string().min(1).optional(),
    periodId: z.string().min(1).optional(),
    requestId: z.uuid().transform((value) => value.toLowerCase()).optional(),
})

export const updateScoreController = async (req: Request<{ matchId: string }>, res: Response) => {
    const body = req.body ?? {}
    const input = scoreInput.parse(body.type ? body : {
        teamId: body.teamId,
        type: 'GOAL',
        value: body.gol,
        minute: Number(body.time),
        roundId: body.roundId,
        requestId: body.requestId,
    })
    const match = await recordScore(req.params.matchId, input, req.user!)
    sendResponse(res, StatusCode.SUCCESS, 'Skor tersimpan.', match)
}

export const endMatchController = async (req: Request<{ matchId: string }>, res: Response) => {
    const roundId = z.string().min(1).optional().parse(req.body?.roundId)
    sendResponse(res, StatusCode.SUCCESS, 'Ronde selesai.', await finishRound(req.params.matchId, roundId, req.user!))
}

const periodActionInput = z.object({
    action: z.enum(['START_SECOND_HALF', 'PAUSE', 'RESUME', 'TIMEOUT', 'FINISH']),
    roundId: z.string().min(1),
    periodId: z.string().min(1),
})

export const soccerPeriodController = async (req: Request<{ matchId: string }>, res: Response) => {
    const input = periodActionInput.parse(req.body)
    const match = await controlSoccerPeriod(req.params.matchId, input, req.user!)
    sendResponse(res, StatusCode.SUCCESS, 'Babak Soccer diperbarui.', match)
}
