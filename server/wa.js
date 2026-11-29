/**
 * WhatsApp Gateway & Notification Service Facade
 */
import {
  formatPhoneNumber,
  replacePlaceholders,
  generateDirectWALink,
  queueNotification,
  retryFailedNotifications,
  listNotificationLogs
} from './engine/notification-service.js';

export {
  formatPhoneNumber,
  replacePlaceholders,
  generateDirectWALink,
  retryFailedNotifications,
  listNotificationLogs
};

export async function sendWhatsAppMessage(params) {
  return queueNotification(params);
}
