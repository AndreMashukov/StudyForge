import { deleteObject, getBlob, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../../config/firebase';

export const MAX_SUPPORT_IMAGES = 3;
export const MAX_SUPPORT_IMAGE_BYTES = 10 * 1024 * 1024;
export const SUPPORT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function validateSupportImages(files: File[]): void {
  if (files.length > MAX_SUPPORT_IMAGES) {
    throw new Error('Attach up to 3 images.');
  }
  for (const file of files) {
    if (!SUPPORT_IMAGE_TYPES.includes(file.type)) {
      throw new Error('Choose PNG, JPEG or WebP images.');
    }
    if (file.size === 0 || file.size > MAX_SUPPORT_IMAGE_BYTES) {
      throw new Error('Each image must be between 1 byte and 10 MB.');
    }
  }
}

export async function uploadSupportAttachments(
  userId: string,
  ticketId: string,
  files: File[],
): Promise<void> {
  validateSupportImages(files);
  const uploads = files.map((file, slot) => ({
    file,
    object: ref(storage, `support-uploads/${userId}/${ticketId}/${slot}`),
  }));
  const results = await Promise.allSettled(
    uploads.map(({ file, object }) =>
      uploadBytes(object, file, { contentType: file.type }),
    ),
  );
  if (results.some((result) => result.status === 'rejected')) {
    await Promise.allSettled(uploads.map(({ object }) => deleteObject(object)));
    throw new Error('Could not upload images. Please try again.');
  }
}

export function loadSupportAttachment(
  userId: string,
  ticketId: string,
  slot: number,
) {
  return getBlob(
    ref(storage, `support-attachments/${userId}/${ticketId}/${slot}.png`),
    MAX_SUPPORT_IMAGE_BYTES,
  );
}
