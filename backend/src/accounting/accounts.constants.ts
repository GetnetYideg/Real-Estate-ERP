import { AccountType, NormalBalance } from '@prisma/client';

/**
 * Standard system account codes seeded into the Chart of Accounts.
 * Kept in one constant map so posting rules, reports, and reconciliation share identical keys.
 */
export const AccountCode = {
  CASH_BANK: '1000',
  ACCOUNTS_RECEIVABLE: '1100',
  OWNER_FUNDS_PAYABLE: '2000',
  SECURITY_DEPOSITS_HELD: '2100',
  TENANT_CREDITS: '2200',
  RETAINED_EARNINGS: '3000',
  MANAGEMENT_FEE_INCOME: '4000',
  LATE_FEE_INCOME: '4100',
  MAINTENANCE_RECOVERY: '4200',
  OTHER_INCOME: '4900',
  MAINTENANCE_EXPENSE: '5000',
  BAD_DEBT: '5100',
} as const;

export interface SystemAccountSeed {
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
}

export const SYSTEM_ACCOUNTS: readonly SystemAccountSeed[] = [
  {
    code: AccountCode.CASH_BANK,
    name: 'Cash / Bank',
    type: AccountType.ASSET,
    normalBalance: NormalBalance.DEBIT,
  },
  {
    code: AccountCode.ACCOUNTS_RECEIVABLE,
    name: 'Accounts Receivable',
    type: AccountType.ASSET,
    normalBalance: NormalBalance.DEBIT,
  },
  {
    code: AccountCode.OWNER_FUNDS_PAYABLE,
    name: 'Owner Funds Payable',
    type: AccountType.LIABILITY,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.SECURITY_DEPOSITS_HELD,
    name: 'Security Deposits Held',
    type: AccountType.LIABILITY,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.TENANT_CREDITS,
    name: 'Tenant Credits',
    type: AccountType.LIABILITY,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.RETAINED_EARNINGS,
    name: 'Retained Earnings',
    type: AccountType.EQUITY,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.MANAGEMENT_FEE_INCOME,
    name: 'Management Fee Income',
    type: AccountType.INCOME,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.LATE_FEE_INCOME,
    name: 'Late Fee Income',
    type: AccountType.INCOME,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.MAINTENANCE_RECOVERY,
    name: 'Maintenance Recovery',
    type: AccountType.INCOME,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.OTHER_INCOME,
    name: 'Other Income',
    type: AccountType.INCOME,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: AccountCode.MAINTENANCE_EXPENSE,
    name: 'Maintenance Expense',
    type: AccountType.EXPENSE,
    normalBalance: NormalBalance.DEBIT,
  },
  {
    code: AccountCode.BAD_DEBT,
    name: 'Bad Debt / Write-offs',
    type: AccountType.EXPENSE,
    normalBalance: NormalBalance.DEBIT,
  },
];
