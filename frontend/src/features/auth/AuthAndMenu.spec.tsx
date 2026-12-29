import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { StaffLayout } from '@/layouts/AppLayouts';
import * as AuthModule from '@/auth/AuthContext';

vi.mock('@/features/notifications/NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));

vi.mock('@/components/GlobalSearch', () => ({
  GlobalSearch: () => <div data-testid="global-search" />,
}));

describe('Role-based navigation menu', () => {
  it('shows Finance & Ledger for ACCOUNTANT but hides Admin pages', () => {
    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u1',
        email: 'acc@example.com',
        role: 'ACCOUNTANT',
        status: 'ACTIVE',
      },
      isInitializing: false,
      sessionExpired: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      clearSessionExpired: vi.fn(),
    });

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/staff/dashboard']}>
          <StaffLayout />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('link', { name: 'Finance & Ledger' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit Logs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('hides Finance & Ledger and Admin pages for PROPERTY_MANAGER', () => {
    vi.spyOn(AuthModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u2',
        email: 'pm@example.com',
        role: 'PROPERTY_MANAGER',
        status: 'ACTIVE',
      },
      isInitializing: false,
      sessionExpired: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      clearSessionExpired: vi.fn(),
    });

    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/staff/dashboard']}>
          <StaffLayout />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('link', { name: 'Leases' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Finance & Ledger' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });
});
