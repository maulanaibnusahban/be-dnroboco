import jwt from 'jsonwebtoken'
import { config } from '../../config/env'
import { AUTH_ROLES, ITokenPayload, Role } from '../types/types'

const issuer = 'dn-roboco'

export function generateToken(payload: ITokenPayload): string {
    return jwt.sign(payload, config.jwtSecret, {
        algorithm: 'HS256',
        expiresIn: '8h',
        issuer,
        audience: 'dn-roboco-api',
    })
}

export function verifyToken(token: string): ITokenPayload {
    const payload = jwt.verify(token, config.jwtSecret, {
        algorithms: ['HS256'],
        issuer,
        audience: 'dn-roboco-api',
    })
    if (
        typeof payload === 'string' ||
        typeof payload.uid !== 'string' || !payload.uid ||
        typeof payload.name !== 'string' ||
        typeof payload.email !== 'string' ||
        !AUTH_ROLES.includes(payload.role)
    ) {
        throw new jwt.JsonWebTokenError('Invalid access token claims')
    }
    return { uid: payload.uid, name: payload.name, email: payload.email, role: payload.role as Role }
}
