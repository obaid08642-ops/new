import { Controller, Get, Post, Body, Query, BadRequestException, NotImplementedException, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { v4 as uuid } from 'uuid';
import { CurrentUser, SelfService } from '../../common/auth.guard';
import { IngestDto, RegisterDto } from '../compat/compat.dto';

const now = () => new Date();

const uid = (u: any) => u?.id || u?._id || u?.user_id;

@Controller('wearables')
@SelfService()
export class WearablesController {
  constructor(@InjectConnection() private conn: Connection) {}

  @Get('devices')
  async devices(@CurrentUser() u: any): Promise<any> {
    const data = await this.conn.collection('wearabledevices').find({ user_id: uid(u) } as any).toArray();
    return { data };
  }

  @Post('devices')
  async register(@CurrentUser() u: any, @Body() body: RegisterDto) {
    if (!body?.kind) throw new BadRequestException('kind_required');
    // 667: registration stays behind the wearables_enabled kill-switch (default on).
    try {
      const cfg: any = await this.conn.collection('system_configs').findOne({ key: 'kill_switches' });
      const sw = Array.isArray(cfg?.value) ? cfg.value.find((s: any) => s?.key === 'wearables_enabled') : null;
      if (sw && sw.value === false) throw new NotImplementedException('wearable_provider_not_enabled');
    } catch (e: any) {
      if (e?.message === 'wearable_provider_not_enabled') throw e;
      // Config store unavailable: stay open (current behaviour).
    }
    const dev = {
      user_id: uid(u),
      kind: String(body.kind).slice(0, 50),
      name: body.name ? String(body.name).slice(0, 100) : null,
      connected_at: now(),
    };
    // F-EH-13: the upsert $set used to include a FRESH uuid id on every
    // re-register, churning the device id (anything referencing it broke).
    // The id is now $setOnInsert — minted once, stable across re-registers —
    // and the response returns the stored row, not the request-shaped copy.
    await this.conn.collection('wearabledevices').updateOne(
      { user_id: uid(u), kind: dev.kind } as any,
      { $set: dev, $setOnInsert: { id: uuid() } },
      { upsert: true },
    );
    // PACK D: explicit `any` — without it tsc infers the findOne result type
    // from 'mongoose/node_modules/mongodb' (TS2742, not portable). The stored
    // row shape is the device document; the annotation changes nothing at runtime.
    const stored: any = await this.conn.collection('wearabledevices').findOne({ user_id: uid(u), kind: dev.kind } as any);
    return { data: stored };
  }

  @Get('data')
  async data(@CurrentUser() u: any, @Query('metric') metric?: string, @Query('days') days = '7'): Promise<any> {
    const since = new Date(Date.now() - (+days || 7) * 86400000);
    const q: any = { user_id: uid(u), recorded_at: { $gte: since } };
    if (metric) q.metric = metric;
    const data = await this.conn.collection('wearabledata').find(q).sort({ recorded_at: 1 }).limit(2000).toArray();
    return { data };
  }

  @Post('data')
  async ingest(@CurrentUser() u: any, @Body() body: IngestDto) {
    const rows = (Array.isArray(body?.samples) ? body.samples : [body]).filter((s: any) => s?.metric && s?.value != null);
    if (!rows.length) throw new BadRequestException('samples_required');
    // F-EH-13: samples were stored unvalidated — Number('abc') persisted
    // NaN and an unparseable recorded_at persisted an Invalid Date, both
    // poisoning the patient's wearable history. Such samples are dropped;
    // the response counts only what was actually stored.
    const docs = rows.slice(0, 500).map((s: any) => ({
      id: uuid(),
      user_id: uid(u),
      metric: String(s.metric).slice(0, 50),
      value: Number(s.value),
      unit: s.unit ? String(s.unit).slice(0, 20) : null,
      source: s.source || 'manual',
      recorded_at: s.recorded_at ? new Date(s.recorded_at) : now(),
    })).filter((d: any) => Number.isFinite(d.value) && !isNaN(d.recorded_at.getTime()));
    if (!docs.length) throw new BadRequestException('samples_required');
    await this.conn.collection('wearabledata').insertMany(docs as any);
    return { inserted: docs.length };
  }
}
