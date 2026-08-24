import { Repository } from 'typeorm';
import { ModelConfig } from '../../entities';
interface ModelConfigDto {
    provider: string;
    model_name: string;
    base_url?: string;
    api_key?: string;
    capability?: string;
    temperature?: number;
    max_tokens?: number;
    is_default?: boolean;
    is_active?: boolean;
}
export declare class ModelConfigsService {
    private readonly configs;
    constructor(configs: Repository<ModelConfig>);
    list(capability?: string): Promise<ModelConfig[]>;
    create(dto: ModelConfigDto): Promise<ModelConfig>;
    update(id: number, dto: Partial<ModelConfigDto>): Promise<ModelConfig>;
    remove(id: number): Promise<{
        id: number;
        deleted: boolean;
    }>;
    private clearDefaultExclusive;
}
export {};
