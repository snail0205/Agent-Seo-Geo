import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { WorkerModule } from './worker/worker.module'
import { WorkerService } from './worker/worker.service'

/**
 * 异步任务 worker 入口:node dist/worker.js
 * 与 API 进程共用代码,但不监听端口 —— 可独立扩容(PRD 11 可扩展性)。
 */
async function bootstrap() {
  const logger = new Logger('WorkerBootstrap')
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: ['log', 'warn', 'error'],
  })
  const worker = app.get(WorkerService)
  await worker.start()

  const shutdown = async (signal: string) => {
    logger.log(`收到 ${signal},等待在途任务收尾...`)
    try {
      await worker.stop()
      await app.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

void bootstrap()
