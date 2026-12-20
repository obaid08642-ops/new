import { Controller, Sse, UseGuards, MessageEvent } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { map } from 'rxjs/operators';
import { OnEvent } from '@nestjs/event-emitter';
import { JwtAuthGuard, CurrentUser } from '../../common/auth.guard';
import { EVENTS } from '../../common/events';

@Controller('notifications')
export class NotificationSseController {
  private readonly subjects = new Map<string, Subject<any>>();

  /**
   * Users-comms F-03: this bridge is what makes the SSE stream a live pipe
   * instead of a dead one — emit() used to have ZERO callers anywhere, so a
   * connected client never received anything. NotificationsService.create()
   * emits NOTIFICATION_CREATED for every notification; user-addressed ones
   * are forwarded to that user's stream here. (Role broadcasts have no
   * single user stream and stay push/inbox only.)
   */
  @OnEvent(EVENTS.NOTIFICATION_CREATED)
  onNotificationCreated(payload: any) {
    if (!payload?.user_id) return;
    this.emit(String(payload.user_id), {
      type: 'notification.created',
      id: payload.id,
      data: {
        id: payload.id,
        title_key: payload.title_key,
        body_key: payload.body_key,
        priority: payload.priority,
      },
    });
  }

  @Sse('stream')
  @UseGuards(JwtAuthGuard)
  stream(@CurrentUser() user: any): Observable<MessageEvent> {
    const subject = this.getOrCreateSubject(user.id);
    return subject.asObservable().pipe(
      map(event => ({
        type: event.type,
        data: JSON.stringify(event.data),
        id: event.id,
        retry: 3000,
      })),
    );
  }

  emit(userId: string, event: { type: string; data: any; id?: string }) {
    this.subjects.get(userId)?.next(event);
  }

  private getOrCreateSubject(userId: string): Subject<any> {
    if (!this.subjects.has(userId)) {
      this.subjects.set(userId, new Subject());
    }
    return this.subjects.get(userId)!;
  }
}
