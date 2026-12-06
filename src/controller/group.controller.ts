import { Request, Response } from 'express'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'
import { createGroupService, getAllGroupsService } from '../service/group.service'

export const createGroupController = async (req: Request<{ tournamentId: string }>, res: Response) => {
    const groups = await createGroupService(req.params.tournamentId)
    sendResponse(res, StatusCode.SUCCESS, 'Grup turnamen tersedia.', groups)
}

export const getAllGroupController = async (req: Request<{ tourId: string }>, res: Response) => {
    const groups = await getAllGroupsService(req.params.tourId)
    sendResponse(res, StatusCode.SUCCESS, 'Grup turnamen tersedia.', groups)
}
