"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const worker_module_1 = require("./worker/worker.module");
const worker_service_1 = require("./worker/worker.service");
async function bootstrap() {
    const logger = new common_1.Logger('WorkerBootstrap');
    const app = await core_1.NestFactory.createApplicationContext(worker_module_1.WorkerModule, {
        logger: ['log', 'warn', 'error'],
    });
    const worker = app.get(worker_service_1.WorkerService);
    await worker.start();
    const shutdown = async (signal) => {
        logger.log(`收到 ${signal},等待在途任务收尾...`);
        try {
            await worker.stop();
            await app.close();
        }
        finally {
            process.exit(0);
        }
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
}
void bootstrap();
//# sourceMappingURL=worker.js.map