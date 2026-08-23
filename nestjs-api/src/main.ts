import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { traceMiddleware } from './common/http'

async function bootstrap() {
    const app = await NestFactory.create(AppModule)
    app.setGlobalPrefix('api')
    app.enableCors({ origin: true })
    app.use(traceMiddleware)
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    const port = Number(process.env.PORT || 3000)
    await app.listen(port)
    console.log(`SeoGeo NestJS API: http://localhost:${port}/api`)
}
void bootstrap()