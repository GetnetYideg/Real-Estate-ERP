import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from './StatusBadge';

describe('StatusBadge', () => {
  it('renders readable status text so state is never conveyed by color alone', () => {
    render(<StatusBadge status="PARTIALLY_PAID" />);
    expect(screen.getByText('PARTIALLY PAID')).toBeInTheDocument();
  });

  it('renders emergency badge text clearly', () => {
    render(<StatusBadge status="EMERGENCY" />);
    expect(screen.getByText('EMERGENCY')).toBeInTheDocument();
  });
});
