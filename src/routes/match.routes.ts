import { Router } from 'express'
import { requireRoles } from '../middleware/auth.middleware'
import { officialMatch } from '../service/field-operations.service'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'
import {
    createMatchController,
    createMatchRoundController,
    createPlayoffController,
    endMatchController,
    getMatchController,
    getMatchRoundController,
    listMatchController,
    setMatchScheduleController,
    soccerPeriodController,
    updateScoreController,
} from '../controller/match.controller'

const router = Router()
const admin = requireRoles('ADMIN')
const officials = requireRoles('ADMIN', 'REFREE')
const participant = requireRoles('PARTICIPANT')

router.post('/create', admin, createMatchController)
router.post('/create/:tourId', admin, createMatchController)
router.post('/playoff/:tourId', admin, createPlayoffController)
router.patch('/schedule/:matchId', admin, setMatchScheduleController)
router.post('/get', getMatchController)
router.get('/ongoing', listMatchController(['SCHEDULED', 'ONGOING']))
router.get('/history', listMatchController(['FINISHED', 'CANCELLED']))
router.get('/team/ongoing', participant, listMatchController(['SCHEDULED', 'ONGOING'], true))
router.get('/team/history', participant, listMatchController(['FINISHED', 'CANCELLED'], true))
router.get('/round/:matchId', getMatchRoundController)
router.get('/official/:matchId', officials, async (req, res) => {
    sendResponse(res, StatusCode.SUCCESS, 'Detail pertandingan wasit.', await officialMatch(req.params.matchId, req.user!))
})
router.post('/period/:matchId', officials, soccerPeriodController)
router.post('/round/:tourId/create/:matchId', officials, createMatchRoundController)
router.put('/score/update/:matchId', officials, updateScoreController)
router.post('/finish-round/:matchId', officials, endMatchController)
router.post('/end/:matchId', officials, endMatchController)

export default router
