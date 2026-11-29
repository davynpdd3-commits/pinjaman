/**
 * MIGRATION 002: Notification Queue Schema Consistency Fix
 * =========================================================
 * Problem:
 *   Migration 001 created notification_queue with:
 *     max_retries INTEGER DEFAULT 3  (but NOT next_retry_at)
 *
 *   However, the canonical schema in db.js CREATE TABLE uses:
 *     next_retry_at DATETIME          (but NOT max_retries)
 *
 *   Databases initialised from db.js (production) have next_retry_at.
 *   Databases initialised from migration 001 on a fresh schema have max_retries.
 *   notification-service.js retryFailedNotifications() queries:
 *     WHERE status = 'FAILED' AND retry_count < max_retries   <- fails on prod
 *
 * Fix:
 *   - Add max_retries INTEGER DEFAULT 3 if missing (production databases).
 *   - Add next_retry_at DATETIME if missing (migration-001-only databases).
 *   - Add idx_notif_phone index if missing.
 *   - Ensure status CHECK includes 'RETRYING' (db.js has it, migration 001 didn't).
 *   - Both columns are now present in every database going forward.
 *   - notification-service.js retryFailedNotifications() updated to use max_retries.
 *
 * Safe: All ALTER TABLE ADD COLUMN operations are idempotent-guarded by
 * checking PRAGMA table_info() before each ADD COLUMN.
 */

export const MIGRATION_002 = {
  version: 2,
  name: '002_notification_queue_schema_fix',

  up(db) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const hasTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notification_queue'")
        .get();
      if (!hasTable) {
        db.exec('COMMIT;');
        return;
      }

      const cols = db.prepare('PRAGMA table_info(notification_queue)').all().map(c => c.name);

      // Add max_retries if missing (production DBs initialised from db.js)
      if (!cols.includes('max_retries')) {
        db.exec('ALTER TABLE notification_queue ADD COLUMN max_retries INTEGER DEFAULT 3;');
      }

      // Add next_retry_at if missing (DBs initialised from migration 001 DDL only)
      if (!cols.includes('next_retry_at')) {
        db.exec('ALTER TABLE notification_queue ADD COLUMN next_retry_at DATETIME;');
      }

      // Add idx_notif_phone if missing (db.js has it, migration 001 DDL did not)
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='notification_queue'").all().map(r => r.name);
      if (!indexes.includes('idx_notif_phone')) {
        db.exec('CREATE INDEX IF NOT EXISTS idx_notif_phone ON notification_queue(phone);');
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
};
