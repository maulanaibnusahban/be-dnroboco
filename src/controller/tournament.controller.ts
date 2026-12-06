import { Request, Response } from 'express'
import { z } from 'zod'
import { sendResponse } from '../utils/func/res'
import { HttpError } from '../utils/func/http-error'
import { StatusCode } from '../utils/types/types'
import { cleanEventFile, eventFilePath, imageExtension, saveEventFile } from '../utils/event-files'
import {
    createTournamentService,
    deleteTournamentService,
    getAllTournamentService,
    getDetailTournamentBySlugService,
    updateSettingService,
    updateTournamentService,
} from '../service/tournament.service'

const EMPTY_DATE = z.literal('').transform(() => null)
const tournamentInput = z.object({
    name: z.string().trim().min(1).max(160),
    slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(160),
    description: z.string().trim().max(10_000).nullable().optional(),
    location: z.string().trim().max(191).nullable().optional(),
    startDate: z.iso.date().or(z.iso.datetime({ offset: true })).transform((value) => new Date(value)),
    endDate: z.iso.date().or(z.iso.datetime({ offset: true })).transform((value) => new Date(value)).or(EMPTY_DATE).nullable().optional(),
    stageType: z.enum(['SINGLE_STAGE', 'DOUBLE_STAGE', 'GROUP_STAGE']),
    playoffType: z.enum(['SINGLE_ELIM', 'DOUBLE_ELIM']).or(z.literal('').transform(() => null)).nullable().optional(),
})

const bestOf = z.number().int().min(1).max(15).refine((value) => value % 2 === 1)
const duration = z.number().positive().max(60)
const settingsInput = z.object({
    defaultBestOf: bestOf.optional(),
    groupBestOf: bestOf.optional(),
    upperBestOf: bestOf.optional(),
    lowerBestOf: bestOf.optional(),
    grandFinalBestOf: bestOf.optional(),
    roundDurationSoccer: duration.optional(),
    roundDurationSumo: duration.optional(),
}).refine((fields) => Object.keys(fields).length > 0)

const imagePrefix = '/api/tournament/images/'

async function storeImage(file?: Express.Multer.File) {
    if (!file) return undefined
    return saveEventFile('tournaments', file.buffer, imageExtension(file.buffer))
}

export const createTournamentController = async (req: Request, res: Response) => {
    const data = tournamentInput.parse(req.body?.data ?? req.body)
    if (data.endDate && data.endDate < data.startDate) {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Tanggal selesai mendahului tanggal mulai.')
    }
    const filename = await storeImage(req.file)
    try {
        const tournament = await createTournamentService({
            ...data,
            image: filename && imagePrefix + filename,
            playoffType: data.stageType === 'GROUP_STAGE' ? null : data.playoffType ?? 'SINGLE_ELIM',
        })
        sendResponse(res, StatusCode.CREATED, 'Turnamen dibuat.', tournament)
    } catch (error) {
        await cleanEventFile('tournaments', filename)
        throw error
    }
}

export const getALlTournamentsController = async (_: Request, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Daftar turnamen.', await getAllTournamentService())
}

export const getDetailTournamentController = async (req: Request<{ slug: string }>, res: Response) => {
    sendResponse(res, StatusCode.SUCCESS, 'Detail turnamen.', await getDetailTournamentBySlugService(req.params.slug))
}

export const updateTournamentController = async (req: Request<{ uid: string }>, res: Response) => {
    const data = tournamentInput.partial().parse(req.body?.data ?? req.body ?? {})
    if (!req.file && Object.keys(data).length === 0) {
        throw new HttpError(StatusCode.BAD_REQUEST, 'Tidak ada data untuk diperbarui.')
    }
    const filename = await storeImage(req.file)
    try {
        const { previousImage, updated } = await updateTournamentService(req.params.uid, {
            ...data,
            image: filename && imagePrefix + filename,
            playoffType: data.stageType === 'GROUP_STAGE' ? null : data.playoffType,
        })
        if (filename && previousImage?.startsWith(imagePrefix)) {
            await cleanEventFile('tournaments', previousImage.slice(imagePrefix.length))
        }
        sendResponse(res, StatusCode.SUCCESS, 'Turnamen diperbarui.', updated)
    } catch (error) {
        await cleanEventFile('tournaments', filename)
        throw error
    }
}

export const deleteTournamentController = async (req: Request<{ uid: string }>, res: Response) => {
    const tournament = await deleteTournamentService(req.params.uid)
    if (tournament.image?.startsWith(imagePrefix)) {
        await cleanEventFile('tournaments', tournament.image.slice(imagePrefix.length))
    }
    sendResponse(res, StatusCode.SUCCESS, 'Turnamen dihapus.')
}

export const updateSettingsController = async (req: Request<{ tourId: string }>, res: Response) => {
    const settings = settingsInput.parse(req.body?.data ?? req.body)
    const updated = await updateSettingService(req.params.tourId, settings)
    sendResponse(res, StatusCode.SUCCESS, 'Pengaturan turnamen diperbarui.', updated)
}

export const serveTournamentImage = (req: Request<{ filename: string }>, res: Response) => {
    res.sendFile(eventFilePath('tournaments', req.params.filename))
}
