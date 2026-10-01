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
export interface ModelConfigView {
    id: number;
    provider: string;
    modelName: string;
    baseUrl: string | null;
    capability: string;
    temperature: number | null;
    maxTokens: number | null;
    isDefault: boolean;
    isActive: boolean;
    createdAt: Date | null;
    apiKeySet: boolean;
    apiKeyStorage: 'encrypted' | 'legacy-plaintext' | 'empty';
}
export declare class ModelConfigsService {
    private readonly configs;
    constructor(configs: Repository<ModelConfig>);
    list(capability?: string): Promise<ModelConfigView[]>;
    create(dto: ModelConfigDto): Promise<ModelConfigView>;
    update(id: number, dto: Partial<ModelConfigDto>): Promise<ModelConfigView>;
    remove(id: number): Promise<{
        id: number;
        deleted: boolean;
    }>;
    private encryptOrFail;
    private toView;
    private clearDefaultExclusive;
}
export {};
