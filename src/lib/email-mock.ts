export type MockEmailMessage = { to: string[]; subject: string; text: string };

/** In-memory Resend stand-in used only in integration-flow tests. */
export class MockResend {
  readonly sent: MockEmailMessage[] = [];
  async send(message: MockEmailMessage) {
    if (!message.to.length) throw new Error('missing_recipient');
    this.sent.push(message);
    return { id: `mock-email-${this.sent.length}` };
  }
}
