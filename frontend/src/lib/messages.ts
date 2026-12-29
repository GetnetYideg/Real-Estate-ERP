export const messages = {
  appName: 'Real Estate ERP',
  demoBanner: 'Demo mode enabled — sample accounts are available below for exploration.',
  offlineBanner: 'You appear to be offline. Changes cannot be saved until connection resumes.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  forbidden: {
    title: 'Access Denied (403)',
    description: 'You do not have permission to view this page.',
  },
  notFound: {
    title: 'Page Not Found (404)',
    description: 'The page you requested does not exist.',
  },
  auth: {
    loginTitle: 'Sign in to your account',
    activateTitle: 'Activate your account',
    forgotTitle: 'Reset your password',
    resetTitle: 'Choose a new password',
    passwordRuleHint: 'Minimum 10 characters; avoid common passwords and your email address.',
  },
  tenant: {
    paymentOutOfScopeTitle: 'How to pay',
    paymentOutOfScopeFallback:
      'Online payments are not yet enabled. Please pay via bank transfer or at the management office.',
  },
  common: {
    save: 'Save',
    cancel: 'Cancel',
    confirm: 'Confirm',
    loading: 'Loading...',
    retry: 'Retry',
    downloadPdf: 'Download PDF',
    exportCsv: 'Export CSV',
    noResults: 'No records found.',
    unsavedChanges: 'You have unsaved changes. Leave this page?',
  },
} as const;
