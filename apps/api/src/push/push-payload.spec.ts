import { buildPushPayload, isPushServiceEndpoint, safePushUrl } from './push-payload';

describe('buildPushPayload', () => {
  const n = {
    id: 'n1',
    type: 'request.approved',
    title: 'Leave approved',
    message: 'Your Casual leave, 12–13 Dec was approved by Priya Sharma.',
    link: '/apply',
  };

  it('carries the bell text in full, the link, the id as tag and the unread count', () => {
    expect(buildPushPayload(n, 3)).toEqual({
      title: 'Leave approved',
      body: 'Your Casual leave, 12–13 Dec was approved by Priya Sharma.',
      url: '/apply',
      tag: 'n1',
      unread: 3,
      type: 'request.approved',
    });
  });

  it('cuts an unusually long message', () => {
    const body = buildPushPayload({ ...n, message: 'x'.repeat(5000) }, 0).body;
    expect(body).toHaveLength(1000);
    expect(body.endsWith('…')).toBe(true);
  });
});

describe('safePushUrl', () => {
  it('keeps in-app paths and replaces anything else with the notifications page', () => {
    expect(safePushUrl('/approvals?status=PENDING&id=1')).toBe('/approvals?status=PENDING&id=1');
    expect(safePushUrl(null)).toBe('/notifications');
    expect(safePushUrl('https://evil.example')).toBe('/notifications');
    expect(safePushUrl('//evil.example/x')).toBe('/notifications');
    expect(safePushUrl('javascript:alert(1)')).toBe('/notifications');
  });
});

describe('isPushServiceEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://web.push.apple.com/QGuQyavXutnMH',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA',
  ])('accepts the browser push service %s', (url) => {
    expect(isPushServiceEndpoint(url)).toBe(true);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc', // not https
    'https://fcm.googleapis.com:8443/fcm/send/abc', // odd port
    'https://localhost/fcm/send',
    'https://169.254.169.254/latest/meta-data',
    'https://evilpush.apple.com.attacker.net/x',
    'https://storage.googleapis.com/bucket',
    'https://user:pw@fcm.googleapis.com/fcm/send/abc',
    'not a url',
  ])('refuses %s', (url) => {
    expect(isPushServiceEndpoint(url)).toBe(false);
  });
});
