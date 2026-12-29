import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from './ui/primitives';

const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;

export function FileUpload({
  onSelectFile,
  disabled = false,
}: {
  onSelectFile: (file: File) => void;
  disabled?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Only PDF, JPG, PNG, and WEBP files are allowed.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('File exceeds the 10 MB limit.');
      return;
    }
    setError(null);
    onSelectFile(file);
  };

  return (
    <div className="space-y-1">
      <label className="inline-block">
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          className="sr-only"
          onChange={handleChange}
          disabled={disabled}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={(e) => {
            (e.currentTarget.previousElementSibling as HTMLInputElement | null)?.click();
          }}
        >
          <Upload className="h-4 w-4" /> Upload file
        </Button>
      </label>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
