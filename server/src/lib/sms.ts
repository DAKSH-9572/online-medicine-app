/**
 * SMS sender (SRS 4.3). The development sender logs to the console; a real
 * provider (for example MSG91 or Twilio) implements the same interface.
 */
export interface SmsSender {
  send(phone: string, message: string): Promise<void>;
}

export const consoleSms: SmsSender = {
  async send(phone, message) {
    console.log(`[sms] to ${phone}: ${message}`);
  },
};

let current: SmsSender = consoleSms;
export const sms = {
  send: (phone: string, message: string) => current.send(phone, message),
  use(sender: SmsSender) {
    current = sender;
  },
};
