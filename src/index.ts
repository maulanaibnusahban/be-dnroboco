import { config, validateConfig } from './config/env'
import express, { ErrorRequestHandler, RequestHandler } from 'express'
import cors from 'cors'
import morgan from 'morgan'
import helmet from 'helmet'
import { Prisma } from '@prisma/client'
import { MulterError } from 'multer'
import { ZodError } from 'zod'
import path from 'node:path'
import http from 'node:http'
import { connectPrisma, prisma } from './config/prisma'
import mainRoutes from './routes/main-routes'
import { setupSocket } from './service/socket.service'
import { HttpError } from './utils/func/http-error'
import { sendResponse } from './utils/func/res'
import { StatusCode } from './utils/types/types'

const app = express()
const server = http.createServer(app)

app.disable('x-powered-by')
app.use(cors({ origin: config.frontendOrigins }))
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
app.use(morgan(':method :status :response-time ms'))
app.use(express.json({ limit: '100kb' }))
app.use('/public', express.static(path.join(__dirname, '../public')))

const health: RequestHandler = async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`
        sendResponse(res, StatusCode.SUCCESS, 'MySQL connected.', { database: 'connected' })
    } catch {
        sendResponse(res, StatusCode.SERVICE_UNAVAILABLE, 'MySQL is unavailable.')
    }
}

app.get('/', (_req, res) => res.send('DN ROBOCO API'))
app.get('/health', health)
app.get('/api/health', health)
app.use('/api', mainRoutes)
app.use((_req, res) => {
    sendResponse(res, StatusCode.NOT_FOUND, 'Endpoint not found.')
})

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
        next(error)
        return
    }
    if (error instanceof HttpError && (error.statusCode < 500 || error.statusCode === StatusCode.SERVICE_UNAVAILABLE)) {
        sendResponse(res, error.statusCode, error.message)
        return
    }
    if (error instanceof ZodError) {
        const fields = error.issues.map(({ path, message }) => ({ path: path.map(String).join('.'), message }))
        sendResponse(res, StatusCode.BAD_REQUEST, 'Periksa kembali data yang dikirim.', fields)
        return
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        switch (error.code) {
            case 'P2002':
                sendResponse(res, StatusCode.CONFLICT, 'This record already exists.')
                return
            case 'P2025':
                sendResponse(res, StatusCode.NOT_FOUND, 'Record not found.')
                return
            case 'P2034':
                sendResponse(res, StatusCode.CONFLICT, 'Data changed during this request. Please retry.')
                return
            case 'P2003':
                sendResponse(res, StatusCode.CONFLICT, 'Other records still reference this record.')
                return
        }
    }
    if (error?.status === 404 && error?.code === 'ENOENT') {
        sendResponse(res, StatusCode.NOT_FOUND, 'File not found.')
        return
    }
    if (error instanceof MulterError) {
        const status = error.code === 'LIMIT_FILE_SIZE' ? StatusCode.PAYLOAD_TOO_LARGE : StatusCode.BAD_REQUEST
        sendResponse(res, status, status === StatusCode.PAYLOAD_TOO_LARGE ? 'Uploaded file exceeds the size limit.' : 'Invalid multipart upload.')
        return
    }
    if (error?.type === 'entity.parse.failed') {
        sendResponse(res, StatusCode.BAD_REQUEST, 'Malformed JSON request.')
        return
    }
    if (error?.type === 'entity.too.large') {
        sendResponse(res, StatusCode.PAYLOAD_TOO_LARGE, 'Request exceeds the size limit.')
        return
    }

    console.error('[API] Unhandled request error:', error instanceof Error ? error.name : 'Unknown error')
    sendResponse(res, StatusCode.INTERNAL_ERROR, 'Terjadi kesalahan pada server.')
}

app.use(handleError)

export async function startServer() {
    validateConfig()
    await connectPrisma()
    const socketServer = setupSocket(server)

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(config.port, config.host, () => {
            server.off('error', reject)
            resolve()
        })
    })
    console.log('DN ROBOCO API listening on http://' + config.host + ':' + config.port)

    const shutdown = () => {
        socketServer.close(() => {
            void prisma.$disconnect().catch(() => { process.exitCode = 1 })
        })
    }

    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    return server
}

if (require.main === module) {
    void startServer().catch(async (error) => {
        const message = error instanceof Prisma.PrismaClientInitializationError
            ? 'Could not connect to MySQL. Verify DATABASE_URL and apply migrations.'
            : error instanceof Error ? error.message : 'Unknown error'
        console.error('[Startup]', message)
        await prisma.$disconnect()
        process.exitCode = 1
    })
}

export default app
