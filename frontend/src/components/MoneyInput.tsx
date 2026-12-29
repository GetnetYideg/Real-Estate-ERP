import React, { useState } from 'react';
import { Input } from './ui/primitives';
import { minorUnitsToDecimalString, parseDecimalToMinorUnits } from '@/lib/money';

interface MoneyInputProps {
  id?: string;
  valueMinor: number;
  onChangeMinor: (minor: number) => void;
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
}

/**
 * Accepts decimal currency strings and emits strict integer minor units.
 */
export function MoneyInput({
  id,
  valueMinor,
  onChangeMinor,
  placeholder = '0.00',
  disabled,
  'aria-label': ariaLabel,
}: MoneyInputProps) {
  const [raw, setRaw] = useState(() =>
    valueMinor === 0 ? '' : minorUnitsToDecimalString(valueMinor),
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setRaw(next);
    if (next.trim() === '') {
      onChangeMinor(0);
      return;
    }
    try {
      onChangeMinor(parseDecimalToMinorUnits(next));
    } catch {
      // let user finish typing before failing validation
    }
  };

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
        $
      </span>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        value={raw}
        onChange={handleChange}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        className="pl-7"
      />
    </div>
  );
}
