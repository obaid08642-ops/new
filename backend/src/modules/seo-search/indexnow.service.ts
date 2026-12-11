import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { timedFetch } from '../../common/external-call';
import { Connection } from 'mongoose';

const DEFAULT_INDEXNOW_KEY = 'nabdplusindexnowkey';
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
/** IndexNow accepts at most 10,000 URLs per request. */
export const INDEXNOW_MAX_URLS_PER_REQUEST = 10_000;
/** Bounded retries per batch on 429/5xx/network failure (best-effort: never fails the caller). */
export const INDEXNOW_MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [250, 1_000];

export interface IndexNowSubmissionResult {
  success: boolean;
  urls_submitted: number;
  statusCode?: number;
  message?: string;
  timestamp: Date;
}

@Injectable()
export class IndexNowService {
  private readonly logger = new Logger(IndexNowService.name);

  constructor(@InjectConnection() private readonly conn: Connection) {}

  getKey(): string {
    return process.env.INDEXNOW_KEY || DEFAULT_INDEXNOW_KEY;
  }

  getHost(): string {
    const pub = process.env.NABD_PUBLIC_URL || 'https://nabd.plus';
    return pub.replace(/^https?:\/\//, '').split('/')[0];
  }

  private sameHost(url: string, host: string): boolean {
    try { return new URL(url).host === host; } catch { return false; }
  }

  /** Sleep between retries; a seam so specs do not wait on real backoff. */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * One batch (<= 10,000 URLs) with bounded retry/backoff on 429, 5xx and
   * network failure. A 4xx other than 429 is a rejection, not transient:
   * retrying it only spends quota. Never throws.
   */
  private async submitBatch(
    host: string,
    key: string,
    keyLocation: string,
    urlList: string[],
  ): Promise<{ success: boolean; statusCode: number; message: string; attempts: number }> {
    let statusCode = 0;
    let message = '';
    for (let attempt = 1; attempt <= INDEXNOW_MAX_ATTEMPTS; attempt++) {
      try {
        const response = await timedFetch(INDEXNOW_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'NabdPlus-IndexNow-Agent/1.0',
          },
          body: JSON.stringify({ host, key, keyLocation, urlList }),
        }, { timeoutMs: 5000, label: 'indexnow' }); // best effort: a timeout is logged below and never fails the caller
        statusCode = response.status;
        // 200: OK, 202: Accepted (valid key and URLs queued)
        if (response.status === 200 || response.status === 202) {
          return { success: true, statusCode, message: 'submitted_successfully', attempts: attempt };
        }
        message = `indexnow_rejected_${response.status}`;
        const transient = response.status === 429 || response.status >= 500;
        if (!transient) return { success: false, statusCode, message, attempts: attempt };
      } catch (err: any) {
        this.logger.warn(`IndexNow submission network error: ${err?.message}`);
        statusCode = 500;
        message = err?.message || 'network_error';
      }
      if (attempt < INDEXNOW_MAX_ATTEMPTS) await this.sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1_000);
    }
    return { success: false, statusCode, message, attempts: INDEXNOW_MAX_ATTEMPTS };
  }

  /**
   * Submit any number of URLs: deduped, same-host filtered, then sent in
   * batches of at most 10,000 (the protocol limit) instead of silently
   * truncating past it. `urls_submitted` counts only URLs in batches the
   * endpoint accepted — it never over-reports what was sent. Best-effort:
   * failures are logged and returned, never thrown to the caller.
   */
  async submitUrls(urls: string[]): Promise<IndexNowSubmissionResult> {
    if (!Array.isArray(urls) || urls.length === 0) {
      return {
        success: false,
        urls_submitted: 0,
        message: 'no_urls_provided',
        timestamp: new Date(),
      };
    }

    const host = this.getHost();
    const key = this.getKey();
    // The patient web serves the key at /indexnow-key.txt (patient-web/app/indexnow-key.txt);
    // IndexNow accepts any keyLocation on the same host.
    const keyLocation = `https://${host}/indexnow-key.txt`;

    // Deduplicate and filter valid URLs
    const cleanUrls = Array.from(
      new Set(
        urls
          // IndexNow refuses a whole batch when one URL is on another host.
          .filter((u) => typeof u === 'string' && /^https?:\/\//.test(u) && this.sameHost(u, host))
          .map((u) => u.trim()),
      ),
    );

    if (cleanUrls.length === 0) {
      return {
        success: false,
        urls_submitted: 0,
        message: 'no_valid_urls_to_submit',
        timestamp: new Date(),
      };
    }

    let submitted = 0;
    let batches = 0;
    let attempts = 0;
    let statusCode = 0;
    let message = 'submitted_successfully';
    for (let i = 0; i < cleanUrls.length; i += INDEXNOW_MAX_URLS_PER_REQUEST) {
      const batch = cleanUrls.slice(i, i + INDEXNOW_MAX_URLS_PER_REQUEST);
      const out = await this.submitBatch(host, key, keyLocation, batch);
      batches++;
      attempts += out.attempts;
      statusCode = out.statusCode;
      if (out.success) submitted += batch.length;
      else message = out.message;
    }
    const success = submitted === cleanUrls.length;

    // Record submission log in database
    try {
      await this.conn.collection('indexnow_submissions').insertOne({
        host,
        key,
        urls_count: submitted,
        urls_requested: cleanUrls.length,
        batches,
        attempts,
        urls: cleanUrls.slice(0, 100), // keep sample of first 100
        statusCode,
        success,
        message,
        createdAt: new Date(),
      });
    } catch (dbErr: any) {
      this.logger.error(`Failed to record indexnow_submissions: ${dbErr?.message}`);
    }

    return {
      success,
      urls_submitted: submitted,
      statusCode,
      message,
      timestamp: new Date(),
    };
  }

  async getRecentSubmissions(limit = 20) {
    return this.conn
      .collection('indexnow_submissions')
      .find({})
      .sort({ createdAt: -1 })
      .limit(limit)
      .project({ _id: 0 })
      .toArray();
  }
}
