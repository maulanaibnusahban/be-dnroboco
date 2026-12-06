import { Router } from 'express'
import { createGroupController, getAllGroupController } from '../controller/group.controller'
import { requireRoles } from '../middleware/auth.middleware'

const router = Router()

router.post('/create/:tournamentId', requireRoles('ADMIN'), createGroupController)
router.get('/get/:tourId', getAllGroupController)

export default router
