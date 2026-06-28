import { redirect } from 'next/navigation';
import { getCurrentUserOrg } from '@/lib/supabase/server';
import AppShell from '@/components/layout/AppShell';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  return <AppShell userEmail={user.email ?? null}>{children}</AppShell>;
}
