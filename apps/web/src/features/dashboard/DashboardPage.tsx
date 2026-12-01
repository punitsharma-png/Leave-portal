'use client';

import { useAuth } from '@/auth/AuthProvider';
import { EmployeeDashboard } from './EmployeeDashboard';
import { StaffDashboard } from './StaffDashboard';

/** One route: the staff dashboard for dashboard.insights (HR / Admin), else the employee one. */
export function DashboardPage() {
  const { can } = useAuth();
  return can('dashboard.insights') ? <StaffDashboard /> : <EmployeeDashboard />;
}
