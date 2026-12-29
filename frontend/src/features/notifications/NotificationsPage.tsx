import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiRequest } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { EmptyState, PageHeader, useToast } from '@/components/Feedback';
import { StatusBadge } from '@/components/StatusBadge';
import { Button, Card } from '@/components/ui/primitives';
import { formatDateTime } from '@/lib/dates';
import { getNotificationLink, NotificationItem } from './NotificationBell';

interface PreferenceItem {
  type: string;
  emailEnabled: boolean;
  inAppEnabled: boolean;
}

export function NotificationsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);

  const { data } = useQuery({
    queryKey: ['notifications', 'page', unreadOnly],
    queryFn: () =>
      apiRequest<{ data: NotificationItem[] }>(
        `/notifications?page=1&limit=50${unreadOnly ? '&unreadOnly=true' : ''}`,
      ),
  });

  const { data: prefs } = useQuery({
    queryKey: ['notifications', 'preferences'],
    queryFn: () => apiRequest<PreferenceItem[]>('/notifications/preferences'),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAll = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      pushToast('All notifications marked read.', 'success');
    },
  });

  const togglePref = useMutation({
    mutationFn: (item: PreferenceItem) =>
      apiRequest('/notifications/preferences', {
        method: 'PATCH',
        body: { preferences: [{ type: item.type, emailEnabled: !item.emailEnabled }] },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications', 'preferences'] }),
  });

  const items = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setUnreadOnly((v) => !v)}>
              {unreadOnly ? 'Show all' : 'Unread only'}
            </Button>
            <Button size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
              Mark all read
            </Button>
          </>
        }
      />

      {items.length === 0 ? (
        <EmptyState title="You're all caught up" description="No notifications match your filter." />
      ) : (
        <div className="space-y-2">
          {items.map((n) => (
            <Card key={n.id} className={`p-4 flex items-start justify-between gap-4 ${n.readAt ? 'opacity-75' : ''}`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Link
                    to={getNotificationLink(n, user?.role ?? '')}
                    className="font-semibold hover:underline"
                  >
                    {n.title}
                  </Link>
                  {!n.readAt && <StatusBadge status="OPEN" />}
                </div>
                <p className="text-sm text-muted-foreground">{n.body}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</p>
              </div>
              {!n.readAt && (
                <Button variant="outline" size="sm" onClick={() => markRead.mutate(n.id)}>
                  Mark read
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {prefs && (
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Email Notification Preferences</h2>
          <p className="mb-3 text-xs text-muted-foreground">In-app notifications are always enabled.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {prefs.map((p) => (
              <label key={p.type} className="flex items-center justify-between rounded border px-3 py-2 text-sm">
                <span>{p.type.replace(/_/g, ' ')}</span>
                <input
                  type="checkbox"
                  checked={p.emailEnabled}
                  onChange={() => togglePref.mutate(p)}
                />
              </label>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
