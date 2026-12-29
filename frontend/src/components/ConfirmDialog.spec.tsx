import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('blocks confirmation when requireReason is true and reason is empty', async () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Void Invoice"
        description="Are you sure?"
        confirmLabel="Void"
        requireReason
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reason is required.');
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Duplicate invoice issued' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith('Duplicate invoice issued');
    });
  });
});
