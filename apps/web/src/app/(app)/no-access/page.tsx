'use client';

import { ShieldOff } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/** For a role with no page permissions at all. */
export default function NoAccessPage() {
  const { logout } = useAuth();
  const router = useRouter();
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <ShieldOff className="size-10 text-muted-foreground" aria-hidden />
        <h2 className="text-lg font-semibold">Your role has no pages yet</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          An administrator needs to give your role at least one permission.
        </p>
        <Button
          variant="outline"
          className="mt-2 h-11"
          onClick={async () => {
            await logout();
            router.replace('/login');
          }}
        >
          Sign out
        </Button>
      </CardContent>
    </Card>
  );
}
