import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { AuthProvider } from '@/auth/AuthProvider';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AuthUser, Permission } from '@/lib/types';
import { setLocation } from './navigation';

export function makeUser(permissions: Permission[], role = 'EMPLOYEE'): AuthUser {
  return {
    id: 'u-1',
    empCode: 'EMP001',
    name: 'Rohan Verma',
    email: 'rohan@acme.test',
    department: 'Engineering',
    designation: 'Software Engineer',
    role: { id: 3, name: role, isSystem: true },
    permissions,
  };
}

/** Renders with query client + auth (signed-in user preset, or null) at the given URL. */
export function renderWithApp(
  ui: ReactElement,
  { user, path = '/' }: { user: AuthUser | null; path?: string },
): RenderResult {
  setLocation(path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['auth', 'me'], user);
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <TooltipProvider>{ui}</TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
}
