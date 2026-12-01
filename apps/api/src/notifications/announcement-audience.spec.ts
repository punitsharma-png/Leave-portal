import { announcementAudience, batches } from './announcement-audience';

const users = [
  { id: 'karan', email: 'karan@acme.test', isActive: true },
  { id: 'hr', email: 'hr@acme.test', isActive: true },
  { id: 'priya', email: 'priya@acme.test', isActive: true }, // HR person's employee account
  { id: 'rohan', email: 'Rohan@acme.test ', isActive: true },
  { id: 'rohan-dup', email: 'rohan@acme.test', isActive: true },
  { id: 'gone', email: 'gone@acme.test', isActive: false },
];

describe('announcementAudience', () => {
  it('excludes the requester and their linked account, and inactive users', () => {
    const a = announcementAudience(users, ['priya', 'hr']);
    expect(a.userIds).toEqual(['karan', 'rohan', 'rohan-dup']);
    expect(a.emails).toEqual(['karan@acme.test', 'rohan@acme.test']);
  });

  it('de-duplicates addresses case-insensitively', () => {
    const a = announcementAudience(users, ['karan']);
    expect(a.emails.filter((e) => e === 'rohan@acme.test')).toHaveLength(1);
  });
});

describe('batches', () => {
  it('splits into batches of the configured size', () => {
    const list = Array.from({ length: 120 }, (_, i) => i);
    expect(batches(list, 50).map((b) => b.length)).toEqual([50, 50, 20]);
    expect(batches([], 50)).toEqual([]);
    expect(batches([1, 2], 0)).toEqual([[1], [2]]);
  });
});
