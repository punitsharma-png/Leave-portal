import { renderTemplate, TEMPLATE_NAMES } from './index';
import { renderSample, SAMPLE_CONTEXT, SAMPLES } from './samples';

const EVIL = `<script>alert("x")</script><img src=x onerror=alert(1)> & "quotes" 'single'`;

describe('email templates', () => {
  it.each(TEMPLATE_NAMES)('%s renders subject, text and HTML (snapshot)', (name) => {
    const email = renderSample(name);
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.html).toContain('#DC2626');
    expect(email.html).toMatch(/^<!doctype html>/);
    expect(email.html).not.toMatch(/display:\s*flex/);
    expect(email.text.length).toBeGreaterThan(50);
    expect(email).toMatchSnapshot();
  });

  it('uses the name and dates in subjects', () => {
    expect(renderSample('request-submitted').subject).toBe(
      'Leave request: Puneet, Casual leave, 10–11 Dec',
    );
    expect(renderSample('leave-announcement').subject).toBe(
      'Puneet is away (leave and WFH): 7–11 Dec',
    );
    expect(
      renderTemplate(
        'leave-announcement',
        {
          ...SAMPLES['leave-announcement'],
          items: SAMPLES['leave-announcement'].items.slice(0, 1),
        },
        SAMPLE_CONTEXT,
      ).subject,
    ).toBe('Puneet is on leave: 7–11 Dec');
  });

  it('escapes every user-supplied value in the HTML', () => {
    const request = { ...SAMPLES['request-submitted'].request, employeeName: EVIL, reason: EVIL };
    const submitted = renderTemplate('request-submitted', { request }, SAMPLE_CONTEXT);
    const rejected = renderTemplate(
      'request-rejected',
      { request, decider: { name: EVIL, roleName: 'HR' }, comment: EVIL },
      SAMPLE_CONTEXT,
    );
    const plan = renderTemplate(
      'plan-submitted',
      { plan: { ...SAMPLES['plan-submitted'].plan, employeeName: EVIL, reason: EVIL } },
      SAMPLE_CONTEXT,
    );
    for (const email of [submitted, rejected, plan]) {
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<img');
      expect(email.html).toContain('&lt;script&gt;');
      expect(email.html).toContain('&quot;quotes&quot;');
      expect(email.html).toContain('&#39;single&#39;');
    }
  });

  it('escapes the name and drops a hostile link in the password emails', () => {
    const reset = renderTemplate(
      'password-reset',
      { ...SAMPLES['password-reset'], name: EVIL, resetUrl: 'javascript:alert(1)' },
      SAMPLE_CONTEXT,
    );
    const changed = renderTemplate(
      'password-changed',
      { ...SAMPLES['password-changed'], name: EVIL },
      SAMPLE_CONTEXT,
    );
    for (const email of [reset, changed]) {
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<img');
      expect(email.html).toContain('&lt;script&gt;');
    }
    expect(reset.html).not.toContain('href="javascript:');
  });

  it('the reset email shows the link in plain text too, with the expiry and the ignore note', () => {
    const email = renderSample('password-reset');
    expect(email.text).toContain(
      'https://leave.example.com/reset-password?token=SAMPLE-TOKEN-NOT-REAL',
    );
    expect(email.text).toMatch(/expires in 30 minutes/);
    expect(email.text).toContain("If you didn't request this, ignore this email");
    expect(email.subject).toBe('Reset your LeaveApp password');
  });

  it('drops non-http links (no javascript: URLs)', () => {
    const email = renderTemplate('test-email', SAMPLES['test-email'], {
      ...SAMPLE_CONTEXT,
      appBaseUrl: 'javascript:alert(1)',
    });
    expect(email.html).not.toContain('javascript:');
  });

  describe('announcement privacy', () => {
    it('never includes the reason, and hides the leave type by default', () => {
      const email = renderSample('leave-announcement');
      for (const part of [email.html, email.text, email.subject]) {
        expect(part).not.toContain('Family visit');
        expect(part).not.toMatch(/casual/i);
      }
      expect(email.text).toContain('On leave');
      expect(email.text).toContain('Working from home');
    });

    it('shows the leave type only when the setting allows it', () => {
      const email = renderTemplate(
        'leave-announcement',
        { ...SAMPLES['leave-announcement'], showLeaveType: true },
        SAMPLE_CONTEXT,
      );
      expect(email.text).toContain('On casual leave');
    });
  });

  it('the auto-approved plan email explains why', () => {
    const email = renderSample('plan-approved');
    expect(email.text).toContain(
      'It was approved automatically because nobody decided it within 2 working days.',
    );
    const fyi = renderTemplate(
      'plan-approved',
      { ...SAMPLES['plan-approved'], forApprovers: true },
      SAMPLE_CONTEXT,
    );
    expect(fyi.subject).toBe("Approved automatically: Puneet's planned leave, 7–11 Dec");
  });

  it('the plan email lists segments, totals, warnings and the auto-approval time', () => {
    const email = renderSample('plan-submitted');
    expect(email.text).toContain('Mon 7 Dec – Tue 8 Dec | Casual leave | 2 days');
    expect(email.text).toContain('Fri 11 Dec | Casual leave (first half) | half a day');
    expect(email.text).toContain('Casual leave 2.5 days · WFH 2 days');
    expect(email.text).toContain('go over the monthly WFH limit');
    expect(email.text).toContain('approved automatically on Wed 2 Dec 2026, 10:30');
  });

  describe('compoff-submitted', () => {
    const data = SAMPLES['compoff-submitted'];
    const render = (over: Partial<typeof data> = {}) =>
      renderTemplate('compoff-submitted', { ...data, ...over }, SAMPLE_CONTEXT);

    it('has the subject, the details and the Review request button', () => {
      const email = render();
      expect(email.subject).toBe('Comp-off request: Puneet, 6 Dec');
      for (const part of [
        'Puneet Arora (EMP012)',
        '6 Dec',
        '8h 30m',
        '1 day',
        'Production release support over the weekend.',
        'Review request',
        'https://leave.example.com/approvals?section=comp-off&amp;id=33333333-3333-4333-8333-333333333333',
      ])
        expect(email.html).toContain(part);
      expect(email.text).toContain('Hours worked');
    });

    it('leaves out the hours when there is no attendance for that day', () => {
      const email = render({ workedMinutes: null });
      expect(email.html).not.toContain('Hours worked');
      expect(email.text).not.toContain('Hours worked');
    });

    it('shows half a day, and never a location', () => {
      const email = render({ days: 0.5 });
      expect(email.html).toContain('half a day');
      expect(`${email.html}${email.text}`).not.toMatch(/location|latitude|longitude|coordinates/i);
    });

    it('escapes the name and the reason', () => {
      const email = render({ employeeName: EVIL, reason: EVIL });
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<img');
      expect(email.html).toContain('&lt;script&gt;');
    });
  });

  describe('compoff-approved and compoff-rejected', () => {
    const approved = SAMPLES['compoff-approved'];
    const rejected = SAMPLES['compoff-rejected'];
    const link = 'https://leave.example.com/apply?tab=comp-off';

    it('approved: says who approved it, what was added and where, with the comment', () => {
      const email = renderTemplate('compoff-approved', approved, SAMPLE_CONTEXT);
      expect(email.subject).toBe('Approved: comp-off, 6 Dec');
      for (const part of [
        'Priya Sharma approved your comp-off',
        'Casual leave',
        'Days added',
        'Thanks for covering the release.',
        'View my comp-off',
        link,
      ])
        expect(email.html).toContain(part);
      expect(email.text).toContain('1 day has been added to your Casual leave balance.');
    });

    it('approved: still reads well when the leave type is unknown, and for half a day', () => {
      const email = renderTemplate(
        'compoff-approved',
        { ...approved, creditedTo: null, comment: null, days: 0.5 },
        SAMPLE_CONTEXT,
      );
      expect(email.text).toContain('half a day has been added to your leave balance.');
      expect(email.html).not.toContain('Added to');
      expect(email.html).not.toContain('Comment from');
    });

    it('rejected: carries the approver reason and adds nothing to the balance', () => {
      const email = renderTemplate('compoff-rejected', rejected, SAMPLE_CONTEXT);
      expect(email.subject).toBe('Not approved: comp-off, 6 Dec');
      for (const part of [
        'Priya Sharma did not approve your comp-off',
        'Nothing was added to your leave balance.',
        'The release work was already part of your weekday plan.',
        link,
      ])
        expect(email.html).toContain(part);
      expect(
        renderTemplate('compoff-rejected', { ...rejected, comment: null }, SAMPLE_CONTEXT).html,
      ).toContain('(no comment)');
    });

    it('escapes the approver name and the comment', () => {
      for (const name of ['compoff-approved', 'compoff-rejected'] as const) {
        const email = renderTemplate(
          name,
          { ...SAMPLES[name], comment: EVIL, decider: { name: EVIL, roleName: 'HR' } },
          SAMPLE_CONTEXT,
        );
        expect(email.html).not.toContain('<script>');
        expect(email.html).toContain('&lt;script&gt;');
      }
    });
  });
});
