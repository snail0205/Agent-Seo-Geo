import { ModelConfigsService } from './model-configs.service';
export declare class CreateModelConfigDto {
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
export declare class UpdateModelConfigDto {
    provider?: string;
    model_name?: string;
    base_url?: string;
    api_key?: string;
    capability?: string;
    temperature?: number;
    max_tokens?: number;
    is_default?: boolean;
    is_active?: boolean;
}
export declare class ModelConfigsController {
    private readonly configs;
    constructor(configs: ModelConfigsService);
    list(capability?: string): Promise<import("./model-configs.service").ModelConfigView[]>;
    create(dto: CreateModelConfigDto): Promise<import("./model-configs.service").ModelConfigView>;
    update(id: number, dto: UpdateModelConfigDto): Promise<import("./model-configs.service").ModelConfigView>;
    remove(id: number): Promise<{
        id: number;
        deleted: boolean;
    }>;
}
