import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { isDbOutageError } from '../../../common/db-outage';
import { ScheduledOnce } from '../../../common/scheduled-once';

@Injectable()
export class RadiologyReminderCron {
  private readonly logger = new Logger(RadiologyReminderCron.name);

  constructor(
    // B5-M12: this injected the CENTRE store ('RadiologyCenterBooking') and then queried it
    // for `state` / `scheduled_at` / `.populate('service_id')` — fields that exist only on the
    // OPS store. The centre schema has `status` (centre vocabulary) and no schedule field at
    // all, so every query matched the empty set and prep reminders never fired. The live
    // booking flow writes to the ops store ('RadiologyBooking': state + scheduled_at, items
    // embedded — there is no service_id to populate), so that is the store scanned here. The
    // centre store cannot participate: it carries no date to remind about.
    @InjectModel('RadiologyBooking') private bkgModel: Model<any>,
    private events: EventEmitter2,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'UTC' })
  @ScheduledOnce()
  async handlePreparationReminders() {
    this.logger.debug('Running Radiology Preparation Reminders Cron Job...');
    const now = new Date();

    let upcoming: any[];
    try {
    // Find upcoming CONFIRMED bookings in the next 24 hours (ops store: state + scheduled_at)
    upcoming = await this.bkgModel.find({
      state: 'CONFIRMED',
      scheduled_at: { $gt: now, $lt: new Date(now.getTime() + 25 * 60 * 60 * 1000) }
    });
    } catch (err: any) {
      if (isDbOutageError(err)) {
        this.logger.warn('radiology reminders skipped (db unavailable)');
        return;
      }
      throw err;
    }

    for (const booking of upcoming) {
      const msDiff = new Date(booking.scheduled_at).getTime() - now.getTime();
      const hoursDiff = Math.round(msDiff / (1000 * 60 * 60));

      // The texts live in the notification keys (notif.rad_reminder_<h>h); NotificationsService onRadPrepReminder.
      if ([24, 12, 2].includes(hoursDiff)) {
        this.events.emit('radiology.prep_reminder', { patient_id: booking.patient_id, booking_id: booking.id, hours: hoursDiff });
        this.logger.debug(`Sent ${hoursDiff}h reminder for booking ${booking.id}`);
      }
    }
  }
}
