'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { RoleView, UserView } from '@/lib/types';

export const PASSWORD_HINT = 'At least 8 characters with a letter and a number.';
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
export function passwordError(value: string): string | undefined {
  return PASSWORD_RULE.test(value)
    ? undefined
    : 'Use 8-72 characters with at least one letter and one number';
}

const optionalDate = z
  .string()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Use a valid date');

const base = z.object({
  empCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,20}$/, 'Employee ID must be 2-20 letters, numbers or -'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().email('Enter a valid email address'),
  mobile: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[0-9+\-\s]{7,20}$/.test(v), 'Enter a valid mobile number'),
  dob: optionalDate,
  department: z.string().trim().max(100),
  designation: z.string().trim().max(100),
  joiningDate: optionalDate,
  managerId: z.string().optional(),
  roleId: z.string().optional(),
  password: z.string(),
});
type FormValues = z.infer<typeof base>;

function schemaFor(isNew: boolean, roleLocked: boolean) {
  return base.superRefine((v, ctx) => {
    if (!roleLocked && !v.roleId)
      ctx.addIssue({ code: 'custom', path: ['roleId'], message: 'Choose a role' });
    if (isNew) {
      const err = passwordError(v.password);
      if (err) ctx.addIssue({ code: 'custom', path: ['password'], message: err });
    }
  });
}

const toForm = (u: UserView | null): FormValues => ({
  empCode: u?.empCode ?? '',
  name: u?.name ?? '',
  email: u?.email ?? '',
  mobile: u?.mobile ?? '',
  dob: u?.dob ?? '',
  department: u?.department ?? '',
  designation: u?.designation ?? '',
  joiningDate: u?.joiningDate ?? '',
  managerId: u?.manager?.id ?? '',
  roleId: u ? String(u.role.id) : '',
  password: '',
});

const TEXT_FIELDS: { name: keyof FormValues; label: string; type?: string; required?: boolean }[] =
  [
    { name: 'empCode', label: 'Employee ID', required: true },
    { name: 'name', label: 'Full name', required: true },
    { name: 'email', label: 'Email', type: 'email', required: true },
    { name: 'mobile', label: 'Mobile', type: 'tel' },
    { name: 'dob', label: 'Date of birth', type: 'date' },
    { name: 'joiningDate', label: 'Joining date', type: 'date' },
    { name: 'department', label: 'Department' },
    { name: 'designation', label: 'Designation' },
  ];

/**
 * Add / edit an account. Role changes go through PATCH /users/:id/role (audit-logged); only
 * roles that apply for leave get balances, so staff (HR / Admin) accounts get none.
 */
export function UserFormDialog({
  user,
  managers = [],
  onClose,
}: {
  user: UserView | 'new' | null;
  managers?: UserView[];
  onClose: () => void;
}) {
  const existing = user && user !== 'new' ? user : null;
  const isNew = user === 'new';
  const { can } = useAuth();
  const roleLocked = existing !== null && !can('roles.manage');
  const queryClient = useQueryClient();
  const roles = useQuery({
    queryKey: qk.roles,
    queryFn: async () => (await api.get<RoleView[]>('/roles')).data,
    enabled: user !== null,
  });
  const form = useForm<FormValues>({
    resolver: zodResolver(schemaFor(isNew, roleLocked)),
    defaultValues: toForm(existing),
  });

  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const profile = {
        empCode: v.empCode,
        name: v.name,
        email: v.email,
        mobile: v.mobile,
        dob: v.dob,
        department: v.department,
        designation: v.designation,
        joiningDate: v.joiningDate,
        managerId: v.managerId || null,
      };
      if (!existing) {
        return (
          await api.post<UserView>('/users', {
            ...profile,
            roleId: Number(v.roleId),
            password: v.password,
          })
        ).data;
      }
      let saved = (await api.patch<UserView>(`/users/${existing.id}`, profile)).data;
      if (!roleLocked && v.roleId && Number(v.roleId) !== existing.role.id) {
        saved = (
          await api.patch<UserView>(`/users/${existing.id}/role`, { roleId: Number(v.roleId) })
        ).data;
      }
      return saved;
    },
    onSuccess: (u) => {
      toast.success(
        existing
          ? 'Account updated'
          : u.isTracked
            ? `${u.name} added with this year's leave balances`
            : `${u.name} added`,
      );
      void queryClient.invalidateQueries({ queryKey: qk.users });
      void queryClient.invalidateQueries({ queryKey: qk.roles });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && onClose()}>
      {user !== null && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{existing ? `Edit ${existing.name}` : 'Add employee'}</DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form
              id="user-form"
              noValidate
              onSubmit={form.handleSubmit((v) => save.mutate(v))}
              className="grid gap-4 sm:grid-cols-2"
            >
              {TEXT_FIELDS.map((f) => (
                <FormField
                  key={f.name}
                  control={form.control}
                  name={f.name}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {f.label}
                        {f.required && <span className="text-primary"> *</span>}
                      </FormLabel>
                      <FormControl>
                        <Input
                          type={f.type ?? 'text'}
                          autoComplete="off"
                          className="h-11"
                          {...field}
                          value={field.value ?? ''}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
              <FormField
                control={form.control}
                name="roleId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Role<span className="text-primary"> *</span>
                    </FormLabel>
                    <Select
                      value={field.value ?? ''}
                      onValueChange={field.onChange}
                      disabled={roleLocked}
                    >
                      <FormControl>
                        <SelectTrigger className="h-11 w-full">
                          <SelectValue placeholder="Choose role" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {(roles.data ?? []).map((r) => (
                          <SelectItem key={r.id} value={String(r.id)}>
                            {r.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {roleLocked
                        ? 'Changing roles needs the Roles permission.'
                        : 'HR and Admin are staff accounts: they take leave from a linked employee account.'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="managerId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Reporting manager</FormLabel>
                    <Select
                      value={field.value || '__none__'}
                      onValueChange={(v) => field.onChange(v === '__none__' ? '' : v)}
                    >
                      <FormControl>
                        <SelectTrigger className="h-11 w-full">
                          <SelectValue placeholder="None" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="__none__">None</SelectItem>
                        {managers
                          .filter((m) => m.isActive && m.id !== existing?.id)
                          .map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name} ({m.role.name})
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {isNew && (
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Temporary password<span className="text-primary"> *</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          type="text"
                          autoComplete="new-password"
                          className="h-11"
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>{PASSWORD_HINT}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </form>
          </Form>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="user-form" className="h-11" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {existing ? 'Save changes' : 'Add employee'}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
