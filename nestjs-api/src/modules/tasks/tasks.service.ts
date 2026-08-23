import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask } from '../../entities'

@Injectable()
export class TasksService {
  constructor(@InjectRepository(AiTask) private readonly tasks: Repository<AiTask>) {}

  list() {
    return this.tasks.find({ order: { id: 'DESC' }, take: 100 })
  }

  async findOne(id: number) {
    const task = await this.tasks.findOne({ where: { id } })
    if (!task) throw new NotFoundException('任务不存在')
    return task
  }
}
