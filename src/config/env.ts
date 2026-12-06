import 'dotenv/config'

const normalizeUrl = (value: string) => new URL(value).origin

const production = process.env.NODE_ENV === 'production'
const port = Number(process.env.PORT || '3001')
const frontendUrl = normalizeUrl(process.env.URL_FRONTEND || 'http://localhost:3000')
const frontendOrigins = [
    frontendUrl,
    ...(process.env.CORS_ORIGINS || '').split(',').map((entry) => entry.trim()).filter(Boolean).map(normalizeUrl),
]
if (!production) frontendOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000')

export const config = {
    production,
    host: process.env.HOST || '127.0.0.1',
    port,
    frontendUrl,
    frontendOrigins: Array.from(new Set(frontendOrigins)),
    baseUrl: normalizeUrl(process.env.BASE_URL || 'http://localhost:' + port),
    jwtSecret: process.env.JWT_SECRET || '',
    databaseUrl: process.env.DATABASE_URL || '',
    resendApiKey: process.env.RESEND_API_KEY,
    mailFrom: process.env.MAIL_FROM,
}

export function validateConfig() {
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
        throw new Error('PORT must be an integer from 1 to 65535')
    }
    if (!config.databaseUrl.startsWith('mysql://')) {
        throw new Error('DATABASE_URL must be a Prisma MySQL connection URL')
    }
    if (production && decodeURIComponent(new URL(config.databaseUrl).username).toLowerCase() === 'root') {
        throw new Error('Configure a dedicated MySQL account for production')
    }
    if (Buffer.byteLength(config.jwtSecret) < 32) {
        throw new Error('JWT_SECRET must contain at least 32 bytes')
    }
    if (production && (!process.env.URL_FRONTEND || !process.env.BASE_URL)) {
        throw new Error('Set URL_FRONTEND and BASE_URL in production')
    }
    if (Boolean(config.resendApiKey) !== Boolean(config.mailFrom)) {
        throw new Error('Configure RESEND_API_KEY and MAIL_FROM together')
    }
}
