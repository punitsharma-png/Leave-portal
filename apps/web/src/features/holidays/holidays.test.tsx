import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { ImportPreview } from '@/lib/types';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { UploadCard } from './UploadCard';

afterEach(() => vi.restoreAllMocks());

function previewWith(errors: boolean): ImportPreview {
  return {
    year: 2026,
    mode: 'replace',
    rows: [
      {
        row: 2,
        rawDate: '2026-01-26',
        date: '2026-01-26',
        name: 'Republic Day',
        status: 'unchanged',
        errors: [],
        warnings: [],
      },
      {
        row: 3,
        rawDate: '2026-11-11',
        date: '2026-11-11',
        name: 'Founders Day',
        status: 'new',
        errors: [],
        warnings: [],
      },
      ...(errors
        ? [
            {
              row: 4,
              rawDate: '2026-02-30',
              date: null,
              name: 'Bad',
              status: 'error' as const,
              errors: ['"2026-02-30" is not a valid date (use YYYY-MM-DD)'],
              warnings: [],
            },
          ]
        : []),
    ],
    toRemove: [{ date: '2026-08-15', name: 'Independence Day' }],
    summary: {
      total: errors ? 3 : 2,
      valid: 2,
      errors: errors ? 1 : 0,
      new: 1,
      update: 0,
      unchanged: 1,
      remove: 1,
    },
  };
}

async function upload(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('radio', { name: /Replace 2026 holidays/ }));
  await user.upload(
    screen.getByLabelText('File'),
    new File(['date,name'], 'h.csv', { type: 'text/csv' }),
  );
  await user.click(screen.getByRole('button', { name: /Check file/ }));
}

describe('UploadCard', () => {
  it('previews rows with errors and blocks the import', async () => {
    mockApi({ 'POST /holidays/upload/preview': () => previewWith(true) });
    const user = userEvent.setup();
    renderWithApp(<UploadCard year={2026} onImported={() => undefined} />, {
      user: makeUser(['holidays.manage'], 'HR'),
    });
    await upload(user);
    expect(await screen.findByText(/is not a valid date/)).toBeInTheDocument();
    expect(screen.getByText('1 existing holiday(s) will be removed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm import/ })).toBeDisabled();
  });

  it('imports the checked rows in the chosen mode', async () => {
    const onImported = vi.fn();
    const spies = mockApi({
      'POST /holidays/upload/preview': () => previewWith(false),
      'POST /holidays/upload/confirm': () => ({
        created: 1,
        updated: 0,
        removed: 1,
        unchanged: 1,
        impact: { recalculated: [], approvedUnchanged: [] },
      }),
    });
    const user = userEvent.setup();
    renderWithApp(<UploadCard year={2026} onImported={onImported} />, {
      user: makeUser(['holidays.manage'], 'HR'),
    });
    await upload(user);
    await user.click(await screen.findByRole('button', { name: /Confirm import/ }));
    await waitFor(() => expect(onImported).toHaveBeenCalled());
    expect(spies.post).toHaveBeenLastCalledWith('/holidays/upload/confirm', {
      year: 2026,
      mode: 'replace',
      rows: [
        { date: '2026-01-26', name: 'Republic Day' },
        { date: '2026-11-11', name: 'Founders Day' },
      ],
    });
  });
});
