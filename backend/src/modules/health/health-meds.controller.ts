import { Controller, Get, Post, Body, BadRequestException, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { v4 as uuid } from 'uuid';
import { CurrentUser, SelfService } from '../../common/auth.guard';
import { AddDto } from '../compat/compat.dto';

const now = () => new Date();

const uid = (u: any) => u?.id || u?._id || u?.user_id;

@Controller('health/medications')
@SelfService()
export class HealthMedsController {
  constructor(@InjectConnection() private conn: Connection) {}

  @Get()
  async list(@CurrentUser() u: any): Promise<any> {
    const data = await this.conn
      .collection('healthmedications')
      .find({ user_id: uid(u), active: { $ne: false } } as any)
      .sort({ created_at: -1 })
      .toArray();
    return { data };
  }

  @Post()
  async add(@CurrentUser() u: any, @Body() body: AddDto) {
    if (!body?.name) throw new BadRequestException('name_required');
    // F-EH-13: times entries were stored as free strings, sliced only — a
    // malformed dose time ('8am', '25:99') silently broke the reminder
    // schedule. Entries are HH:MM strings (the clients send ['08:00']); any
    // other shape rejects the add instead of storing a broken schedule.
    // form/source were likewise stored uncapped; they are capped like
    // name/dosage now.
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    const times = Array.isArray(body.times) ? body.times.slice(0, 6) : [];
    for (const t of times) {
      if (typeof t !== 'string' || !hhmm.test(t)) throw new BadRequestException('invalid_time_format');
    }
    const med = {
      id: uuid(),
      user_id: uid(u),
      name: String(body.name).slice(0, 200),
      dosage: body.dosage ? String(body.dosage).slice(0, 100) : null,
      form: body.form ? String(body.form).slice(0, 50) : 'tablet',
      times,
      source: body.source ? String(body.source).slice(0, 50) : 'manual',
      active: true,
      created_at: now(),
    };
    await this.conn.collection('healthmedications').insertOne(med as any);
    return { data: med };
  }
}
