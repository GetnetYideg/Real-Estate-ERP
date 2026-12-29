import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { apiRequest } from '@/api/client';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/primitives';

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export function getNotificationLink(n: NotificationItem, role: string): string {
  if (n.entityType === 'Invoice') return role === 'TENANT' ? '/tenant/invoices' : '/staff/billing';
  if (n.entityType === 'Payment') return role === 'TENANT' ? '/tenant/invoices' : '/staff/billing';
  if (n.entityType === 'WorkOrder') {
    if (role === 'TENANT') return '/tenant/maintenance';
    if (role === 'VENDOR') return '/vendor/jobs';
    if (role === 'OWNER') return '/owner/work-orders';
    return '/staff/maintenance';
  }
  if (n.entityType === 'OwnerStatement') return role === 'OWNER' ? '/owner/statements' : '/staff/finance';
  return '/notifications';
}

export function NotificationBell({ role }: { role: string }) {
  const queryClient = useQueryClient();
  const [tabVisible, setTabVisible] = useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true,
  );

  useEffect(() => {
    const handler = () => setTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, []);

  const { data: countData } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => apiRequest<{ unreadCount: number }>('/notifications/unread-count'),
    refetchInterval: tabVisible ? 30_000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: listData } = useQuery({
    queryKey: ['notifications', 'latest'],
    queryFn: () => apiRequest<{ data: NotificationItem[] }>('/notifications?page=1&limit=5'),
    enabled: tabVisible,
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const unread = countData?.unreadCount ?? 0;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications (${unread} unread)`} className="relative">
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-80 rounded-lg border bg-card p-2 shadow-lg"
        >
          <div className="flex items-center justify-between px-2 py-1.5">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => markAllMutation.mutate()}
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {(listData?.data ?? []).length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">No notifications yet.</p>
            ) : (
              (listData?.data ?? []).map((item) => (
                <DropdownMenu.Item key={item.id} asChild>
                  <Link
                    to={getNotificationLink(item, role)}
                    className={`block rounded-md px-2 py-2 text-xs hover:bg-accent ${
                      item.readAt ? 'opacity-70' : 'bg-primary/5 font-medium'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{item.title}</span>
                      {!item.readAt && <StatusBadge status="OPEN" className="text-[10px] px-1.5 py-0" />}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-muted-foreground">{item.body}</p>
                  </Link>
                </DropdownMenu.Item>
              ))
            )}
          </div>
          <div className="mt-1 border-t pt-1">
            <DropdownMenu.Item asChild>
              <Link
                to="/notifications"
                className="block rounded-md px-2 py-1.5 text-center text-xs font-medium text-primary hover:bg-accent"
              >
                View all notifications
              </Link>
            </DropdownMenu.Item>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
