import { RequestHandler } from 'express'
import { sendResponse } from '../utils/func/res'
import { verifyToken } from '../utils/func/jwt'
import { ITokenPayload, Role, StatusCode } from '../utils/types/types'
import { prisma } from '../config/prisma'

declare global {
    namespace Express {
        interface Request {
            user?: ITokenPayload
        }
    }
}

export function requireRoles(...roles: Role[]): RequestHandler {
    return async (req, res, next) => {
        const token = req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1]
        if (!token) {
            sendResponse(res, StatusCode.UNAUTHORIZED, 'Access token is required')
            return
        }

        let user: ITokenPayload
        try {
            user = verifyToken(token)
        } catch {
            sendResponse(res, StatusCode.UNAUTHORIZED, 'Access token is invalid or expired')
            return
        }

        try {
            if (user.role === 'PARTICIPANT') {
                const team = await prisma.team.findUnique({ where: { uid: user.uid }, select: { uid: true } })
                if (!team) {
                    sendResponse(res, StatusCode.UNAUTHORIZED, 'Account is no longer available')
                    return
                }
            } else {
                const staff = await prisma.user.findUnique({ where: { uid: user.uid }, select: { role: true } })
                if (!staff) {
                    sendResponse(res, StatusCode.UNAUTHORIZED, 'Account is no longer available')
                    return
                }
                user.role = staff.role
            }

            if (roles.length && !roles.includes(user.role)) {
                sendResponse(res, StatusCode.FORBIDDEN, 'You do not have permission to access this resource')
                return
            }
            req.user = user
            next()
        } catch (error) {
            next(error)
        }
    }
}

export default requireRoles()
