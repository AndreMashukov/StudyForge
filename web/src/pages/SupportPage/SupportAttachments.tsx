import React, { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Label } from '../../components/ui/Label';
import {
  loadSupportAttachment,
  SUPPORT_IMAGE_TYPES,
  validateSupportImages,
} from './supportAttachmentStorage';
import type { SupportAttachment } from './supportFirestore';

const ImagePreview = ({ file }: { file: File }) => {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url ? (
    <img
      src={url}
      alt={file.name}
      className="h-24 w-24 rounded object-contain bg-muted"
    />
  ) : null;
};

export const SupportAttachmentPicker = ({
  files,
  onChange,
  disabled,
  billing,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled: boolean;
  billing: boolean;
}) => {
  const [error, setError] = useState('');
  const addFiles = (added: File[]) => {
    if (disabled || !added.length) return;
    try {
      const next = [...files, ...added];
      validateSupportImages(next);
      onChange(next);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not attach images.');
    }
  };
  return (
    <div className="space-y-2">
      <Label htmlFor="support-attachments">Attachments (optional)</Label>
      <div
        className="rounded-lg border border-dashed border-border p-4 space-y-2"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <input
          id="support-attachments"
          type="file"
          multiple
          accept={SUPPORT_IMAGE_TYPES.join(',')}
          disabled={disabled}
          className="block w-full text-sm"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
        <p className="text-sm text-muted-foreground">
          Drop or paste screenshots here. Up to 3 images, 10 MB each.
        </p>
        <p className="text-sm text-muted-foreground">
          {billing
            ? 'Staff can view these images. Hide card numbers and other sensitive information.'
            : 'AI may analyze screenshots to help diagnose the bug. Hide personal information, passwords and payment details.'}
        </p>
        <div className="flex flex-wrap gap-3">
          {files.map((file, index) => (
            <div key={`${file.name}-${index}`} className="space-y-1">
              <ImagePreview file={file} />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                aria-label={`Remove ${file.name}`}
                onClick={() => {
                  onChange(files.filter((_, i) => i !== index));
                  setError('');
                }}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
};

const TicketImage = ({
  userId,
  ticketId,
  slot,
}: {
  userId: string;
  ticketId: string;
  slot: number;
}) => {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setUrl('');
    setError(false);
    loadSupportAttachment(userId, ticketId, slot)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [userId, ticketId, slot]);
  if (error)
    return <p className="text-sm text-muted-foreground">Image unavailable.</p>;
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      <img
        src={url}
        alt={`Attachment ${slot + 1}`}
        className="max-h-48 max-w-full rounded-lg border object-contain"
      />
    </a>
  ) : (
    <p className="text-sm text-muted-foreground">Loading image…</p>
  );
};

export const SupportTicketAttachments = ({
  userId,
  ticketId,
  attachments,
}: {
  userId: string;
  ticketId: string;
  attachments: SupportAttachment[];
}) =>
  attachments.length ? (
    <section className="mb-6 space-y-2">
      <h2 className="text-sm font-medium">Attachments</h2>
      <div className="flex flex-wrap gap-3">
        {attachments.map(({ slot, status }) =>
          status === 'ready' ? (
            <TicketImage
              key={slot}
              userId={userId}
              ticketId={ticketId}
              slot={slot}
            />
          ) : (
            <p key={slot} className="text-sm text-muted-foreground">
              Image {slot + 1}:{' '}
              {status === 'pending'
                ? 'Processing…'
                : status === 'expired'
                  ? 'Expired'
                  : 'Could not be accepted'}
            </p>
          ),
        )}
      </div>
    </section>
  ) : null;
