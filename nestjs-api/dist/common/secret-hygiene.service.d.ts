import { OnApplicationBootstrap } from '@nestjs/common';
import { Repository } from 'typeorm';
import { CmsSite, ModelConfig } from '../entities';
export declare class SecretHygieneService implements OnApplicationBootstrap {
    private readonly modelConfigs;
    private readonly cmsSites;
    private readonly logger;
    constructor(modelConfigs: Repository<ModelConfig>, cmsSites: Repository<CmsSite>);
    onApplicationBootstrap(): Promise<void>;
    private migrateModelKeys;
    private migrateCmsSecrets;
}
