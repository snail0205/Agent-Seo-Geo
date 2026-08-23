  import {
      Column,
      CreateDateColumn,
      Entity,
      JoinColumn,
      ManyToOne,
      PrimaryGeneratedColumn,
    } from 'typeorm'

    @Entity('projects')
    export class Project {
      @PrimaryGeneratedColumn()
      id: number

      @Column({ length: 255 })
      name: string

      @Column({ length: 255, nullable: true })
      domain: string | null

      @Column({ length: 16, default: 'en' })
      language: string

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('keywords')
    export class Keyword {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ length: 500 })
      keyword: string

      @Column({
        name: 'search_volume',
        type: 'bigint',
        default: 0,
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      searchVolume: number

      @Column({ name: 'kd_score', type: 'int', default: 0 })
      kdScore: number

      @Column({ length: 32, nullable: true })
      intent: string | null

      @Column({
        name: 'cluster_id',
        type: 'bigint',
        nullable: true,
        transformer: { to: (v: number | null) => v, from: (v: string | number | null) => (v == null ? null : Number(v)) },
      })
      clusterId: number | null

      @Column({ name: 'priority_score', type: 'int', default: 0 })
      priorityScore: number

      @Column({ length: 32, default: 'draft' })
      status: string

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('articles')
    export class Article {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @ManyToOne(() => Keyword, { onDelete: 'SET NULL' })
      @JoinColumn({ name: 'keyword_id' })
      keyword: Keyword | null

      @Column({ length: 500, nullable: true })
      title: string | null

      @Column({ name: 'content_html', type: 'text', nullable: true })
      contentHtml: string | null

      @Column({ name: 'outline_json', type: 'jsonb', nullable: true })
      outlineJson: Record<string, unknown> | null

      @Column({ length: 32, default: 'draft' })
      status: string

      @Column({ name: 'model_provider', length: 32, nullable: true })
      modelProvider: string | null

      @Column({ name: 'model_name', length: 128, nullable: true })
      modelName: string | null

      @Column({
        name: 'confidence',
        type: 'numeric',
        precision: 5,
        scale: 2,
        nullable: true,
        transformer: { to: (v: number | null) => v, from: (v: string | null) => (v == null ? null : Number(v)) },
      })
      confidence: number | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('ai_tasks')
    export class AiTask {
      @PrimaryGeneratedColumn()
      id: number

      @Column({ name: 'task_type', length: 64 })
      taskType: string

      @Column({ length: 32, default: 'pending' })
      status: string

      @Column({ length: 64, nullable: true })
      stage: string | null

      @Column({ name: 'input_json', type: 'jsonb', nullable: true })
      inputJson: Record<string, unknown> | null

      @Column({ name: 'output_json', type: 'jsonb', nullable: true })
      outputJson: Record<string, unknown> | null

      @Column({ name: 'error_message', type: 'text', nullable: true })
      errorMessage: string | null

      @Column({ name: 'trace_id', length: 64, nullable: true })
      traceId: string | null

      @Column({ name: 'model_provider', length: 32, nullable: true })
      modelProvider: string | null

      @Column({ name: 'model_name', length: 128, nullable: true })
      modelName: string | null

      @Column({ name: 'duration_ms', type: 'int', nullable: true })
      durationMs: number | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date

      @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
      startedAt: Date | null

      @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
      finishedAt: Date | null
    }

    @Entity('audit_reports')
    export class AuditReport{
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ length: 2048, nullable: true })
      url: string | null

      @Column({ name: 'audit_type', length: 32, default: 'page' })
      auditType: string

      @Column({ name: 'result_json', type: 'jsonb', nullable: true })
      resultJson: Record<string, unknown> | null

      @Column({ type: 'int', default: 0 })
      score: number

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('model_configs')
      export class ModelConfig {
        @PrimaryGeneratedColumn()
        id: number

        @Column({ length: 32 })
        provider: string

        @Column({ name: 'model_name', length: 128 })
        modelName: string

        @Column({ name: 'base_url', length: 512, nullable: true })
        baseUrl: string | null

        @Column({ name: 'api_key', length: 512, nullable: true })
        apiKey: string | null

        @Column({ length: 32, default: 'chat' })
        capability: string

        @Column({
          name: 'temperature',
          type: 'numeric',
          precision: 4,
          scale: 2,
          default: 0.7,
          transformer: { to: (v: number | null) => v, from: (v: string | null) => (v == null ? null : Number(v)) },
        })
        temperature: number | null

        @Column({ name: 'max_tokens', type: 'int', default: 2048 })
        maxTokens: number

        @Column({ name: 'is_default', type: 'boolean', default: false })
        isDefault: boolean

        @Column({ name: 'is_active', type: 'boolean', default: true })
        isActive: boolean

        @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
        createdAt: Date
    }
