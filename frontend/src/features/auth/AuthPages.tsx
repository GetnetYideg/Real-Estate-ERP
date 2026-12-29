import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '@/api/client';
import { getDisplayName, useAuth } from '@/auth/AuthContext';
import { Button, Card, Input, Label } from '@/components/ui/primitives';
import { useToast } from '@/components/Feedback';
import { getErrorMessage } from '@/lib/errors';
import { messages } from '@/lib/messages';
import { getPortalHome } from '@/routes/access';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@realestate-erp.local', pw: 'ChangeMe123!Admin' },
  { label: 'Manager', email: 'manager@realestate-erp.local', pw: 'DemoPass123!Erp' },
  { label: 'Accountant', email: 'accountant@realestate-erp.local', pw: 'DemoPass123!Erp' },
  { label: 'Owner', email: 'owner1@realestate-erp.local', pw: 'DemoPass123!Erp' },
  { label: 'Tenant', email: 'tenant1@realestate-erp.local', pw: 'DemoPass123!Erp' },
  { label: 'Vendor', email: 'vendor1@realestate-erp.local', pw: 'DemoPass123!Erp' },
];

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const passwordSchema = z.object({
  password: z.string().min(10, 'Password must be at least 10 characters'),
});

export function LoginPage() {
  const { login, sessionExpired, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState } = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });

  const from = (location.state as { from?: string } | null)?.from;

  const onSubmit = async (values: z.infer<typeof loginSchema>) => {
    setError(null);
    clearSessionExpired();
    try {
      const user = await login(values.email, values.password);
      navigate(from && from.startsWith('/') ? from : getPortalHome(user.role), { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-bold">{messages.auth.loginTitle}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{messages.appName}</p>

        {sessionExpired && (
          <div role="alert" className="mt-4 rounded-md bg-amber-100 p-3 text-xs text-amber-900">
            {messages.sessionExpired}
          </div>
        )}
        {error && (
          <div role="alert" className="mt-4 rounded-md bg-rose-100 p-3 text-xs text-rose-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="login-email">Email</Label>
            <Input id="login-email" type="email" autoComplete="email" {...register('email')} />
            {formState.errors.email && (
              <p className="text-xs text-destructive">{formState.errors.email.message}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="login-password">Password</Label>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              {...register('password')}
            />
            {formState.errors.password && (
              <p className="text-xs text-destructive">{formState.errors.password.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>

        <div className="mt-4 text-center text-xs">
          <Link to="/forgot-password" className="text-primary hover:underline">
            Forgot password?
          </Link>
        </div>

        {import.meta.env.VITE_DEMO_MODE === 'true' && (
          <div className="mt-6 border-t pt-4">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Demo Accounts</p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <Button
                  key={acc.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setValue('email', acc.email);
                    setValue('password', acc.pw);
                  }}
                >
                  {acc.label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export function ActivateAccountPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof passwordSchema>>({
    resolver: zodResolver(passwordSchema),
  });

  const strength = pw.length >= 14 ? 'Strong' : pw.length >= 10 ? 'Acceptable' : 'Too short';

  const onSubmit = async (values: z.infer<typeof passwordSchema>) => {
    setError(null);
    try {
      await apiRequest('/auth/activate', {
        method: 'POST',
        body: { token, password: values.password },
        skipAuthRefresh: true,
      });
      pushToast('Account activated! Please sign in.', 'success');
      navigate('/login');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-bold">{messages.auth.activateTitle}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{messages.auth.passwordRuleHint}</p>
        {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
        <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="activate-pw">Choose password</Label>
            <Input
              id="activate-pw"
              type="password"
              {...register('password', { onChange: (e) => setPw(e.target.value) })}
            />
            <p className="text-xs text-muted-foreground">Strength: {strength}</p>
            {formState.errors.password && (
              <p className="text-xs text-destructive">{formState.errors.password.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={!token || formState.isSubmitting}>
            Activate account
          </Button>
        </form>
      </Card>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/auth/forgot-password', {
      method: 'POST',
      body: { email },
      skipAuthRefresh: true,
    });
    setSent(true);
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-bold">{messages.auth.forgotTitle}</h1>
        {sent ? (
          <p className="mt-3 text-sm text-muted-foreground">
            If an active account matches that email, a password reset link has been sent.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Email</Label>
              <Input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full">
              Send reset link
            </Button>
          </form>
        )}
        <div className="mt-4 text-center text-xs">
          <Link to="/login" className="text-primary hover:underline">
            Back to login
          </Link>
        </div>
      </Card>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { token, newPassword },
        skipAuthRefresh: true,
      });
      pushToast('Password reset successfully.', 'success');
      navigate('/login');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-bold">{messages.auth.resetTitle}</h1>
        {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="reset-pw">New password</Label>
            <Input
              id="reset-pw"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={!token}>
            Set new password
          </Button>
        </form>
      </Card>
    </div>
  );
}

export function ProfilePage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const onChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      pushToast('Password updated and other sessions revoked.', 'success');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      pushToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <Card className="p-6">
        <h1 className="text-xl font-bold">Profile</h1>
        <dl className="mt-4 space-y-2 text-sm">
          <div>
            <dt className="text-muted-foreground">Name</dt>
            <dd className="font-medium">{getDisplayName(user)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="font-medium">{user?.email}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Role</dt>
            <dd className="font-medium">{user?.role}</dd>
          </div>
        </dl>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold">Change Password</h2>
        <form onSubmit={onChangePw} className="mt-4 space-y-3">
          <div className="space-y-1">
            <Label htmlFor="cpw">Current password</Label>
            <Input
              id="cpw"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="npw">New password</Label>
            <Input
              id="npw"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Updating...' : 'Update password'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
