import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { loginTeamController, loginUserController } from '../controller/auth/login.controller'
import { listUsersController, registerUserController } from '../controller/auth/register.controller'
import { forgotPasswordController } from '../controller/auth/forgot.controller'
import { resetPasswordController } from '../controller/auth/reset.controller'
import { requireRoles } from '../middleware/auth.middleware'
import { sendResponse } from '../utils/func/res'
import { StatusCode } from '../utils/types/types'

const router = Router()
const authRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => sendResponse(res, StatusCode.TOO_MANY_REQUESTS, 'Terlalu banyak percobaan. Coba lagi nanti.'),
})

router.get('/users', requireRoles('ADMIN'), listUsersController)
router.post('/user/login', authRateLimit, loginUserController)
router.post('/participant/login', authRateLimit, loginTeamController)
router.post('/user/register', requireRoles('ADMIN'), registerUserController)
router.post('/user/forgot-password', authRateLimit, forgotPasswordController)
router.post('/user/reset-password', authRateLimit, resetPasswordController)

export default router
