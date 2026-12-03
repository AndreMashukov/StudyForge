import { getStorage } from 'firebase-admin/storage';
import {
  DocumentEnhanced as Document,
  DocumentMetadataEnhanced as DocumentMetadata,
  DocumentContentFormat,
  IDocumentContentResult,
  resolveDocumentContentFormat,
  StorageFile,
  StorageMetadata,
} from '@shared-types';
import { logger } from 'firebase-functions/v2';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { UsageLimitError } from '@study-forge/backend-core/services/usage-limit-error';
import {
  adjustUserStorageUsage,
  releaseUserStorageReservation,
  reserveUserStorageBytes,
  settleUserStorageReservation,
} from '@study-forge/backend-core/services/usage-limits-service';
import {
  buildDocumentHtmlStoragePath,
  buildDocumentMarkdownStoragePath,
  countWordsFromContent,
  resolveDocumentStoragePath,
} from './document-html/html-utils';

const MAX_DOCUMENT_CONTENT_BYTES = 5 * 1024 * 1024;

/**
 * Service for managing document storage in Firebase Storage.
 * Supports HTML (`content.html`) and legacy markdown (`content.md`) bodies.
 */
export class DocumentService {
  private static _storage: ReturnType<typeof getStorage> | null = null;

  private static get storage() {
    if (!this._storage) {
      this._storage = getStorage();
    }
    return this._storage;
  }

  static getBucket() {
    const isEmulator = !!process.env.FUNCTIONS_EMULATOR || !!process.env.FIREBASE_STORAGE_EMULATOR_HOST;

    // In production, prefer FIREBASE_CONFIG.storageBucket — Firebase injects this automatically
    // at runtime and it always points to the correct default bucket
    // (e.g. code-insights-quiz-ai.firebasestorage.app).
    // In the emulator, FIREBASE_CONFIG may not be set or may differ, so fall back to
    // STORAGE_BUCKET env var (which uses the .appspot.com form the emulator expects).
    let bucketName: string | undefined;
    if (!isEmulator && process.env.FIREBASE_CONFIG) {
      try {
        const firebaseConfig = JSON.parse(process.env.FIREBASE_CONFIG) as { storageBucket?: string };
        bucketName = firebaseConfig.storageBucket;
      } catch {
        // ignore parse errors — fall through to STORAGE_BUCKET
      }
    }
    if (!bucketName) {
      bucketName = process.env.STORAGE_BUCKET;
    }

    // Storage emulator uses a single namespace; `.appspot.com` and `.firebasestorage.app` are
    // different buckets. Seed scripts and uploads use `.appspot.com` — if env points at
    // `.firebasestorage.app` or STORAGE_BUCKET is missing, reads fail with opaque INTERNAL errors.
    if (isEmulator) {
      if (bucketName?.endsWith('.firebasestorage.app')) {
        const projectId = bucketName.replace(/\.firebasestorage\.app$/, '');
        bucketName = `${projectId}.appspot.com`;
      }
      if (!bucketName) {
        const projectId =
          process.env.GCLOUD_PROJECT ||
          process.env.GCP_PROJECT ||
          process.env.GOOGLE_CLOUD_PROJECT ||
          '';
        if (projectId) {
          bucketName = `${projectId}.appspot.com`;
        }
      }
    }

    logger.info('[DocumentService] getBucket() resolved', {
      bucketName: bucketName || '(not set)',
      FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST || '(not set)',
      FUNCTIONS_EMULATOR: process.env.FUNCTIONS_EMULATOR || '(not set)',
      STORAGE_BUCKET: process.env.STORAGE_BUCKET || '(not set)',
      isEmulator,
      source: !isEmulator && process.env.FIREBASE_CONFIG ? 'FIREBASE_CONFIG' : 'STORAGE_BUCKET',
    });

    return bucketName ? this.storage.bucket(bucketName) : this.storage.bucket();
  }

  /**
   * Upload markdown content to Firebase Storage
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   * @param content - The markdown content to store
   * @param metadata - Document metadata
   * @returns Storage file information including download URL
   */
  static async uploadDocument(
    userId: string,
    documentId: string,
    content: string,
    metadata: DocumentMetadata,
    options?: { contentFormat?: DocumentContentFormat }
  ): Promise<StorageFile> {
    const contentFormat = options?.contentFormat ?? 'markdown';
    try {
      const bucket = this.getBucket();
      const filePath = resolveDocumentStoragePath(userId, documentId, contentFormat);
      const file = bucket.file(filePath);
      const contentType =
        contentFormat === 'html' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8';

      logger.info('Uploading document to Storage', {
        userId,
        documentId,
        filePath,
        contentFormat,
        contentLength: content.length,
      });

      const contentBuffer = Buffer.from(content, 'utf8');
      const nextSize = contentBuffer.length;

      let previousSize = 0;
      const [fileExists] = await file.exists();
      if (fileExists) {
        const [existingMetadata] = await file.getMetadata();
        previousSize = parseInt(String(existingMetadata.size || '0'), 10);
      }

      const reservedBytes = Math.max(0, nextSize - previousSize);
      if (reservedBytes > 0) {
        await reserveUserStorageBytes(userId, reservedBytes);
      }

      try {
        await file.save(contentBuffer, {
          metadata: {
            contentType,
            cacheControl: 'private, max-age=0, must-revalidate',
            customMetadata: {
              documentId,
              title: metadata.title || 'Untitled Document',
              sourceType: metadata.sourceType || 'upload',
              wordCount: (metadata.wordCount || 0).toString(),
              contentFormat,
              createdAt: (metadata.createdAt || new Date()).toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
          resumable: false,
          validation: 'crc32c',
        });

        // Get file metadata for response
        const [fileMetadata] = await file.getMetadata();

        // Generate download URL - use different approach for emulator vs production
        let downloadUrl: string;

        // Check if running in emulator environment
        const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true' ||
                          process.env.NODE_ENV === 'development';

        if (isEmulator) {
          // For emulator, use public URL or direct access URL
          // Note: This is for development only, production should use signed URLs
          downloadUrl = `https://storage.googleapis.com/${bucket.name}/${filePath}`;
          logger.info('Using emulator-compatible URL for development', { filePath });
        } else {
          // Production: Generate signed URL for download (24 hours expiry)
          try {
            const [signedUrl] = await file.getSignedUrl({
              action: 'read',
              expires: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
            });
            downloadUrl = signedUrl;
          } catch (signedUrlError) {
            logger.warn('Failed to generate signed URL, falling back to public URL', {
              error: signedUrlError instanceof Error ? signedUrlError.message : String(signedUrlError)
            });
            downloadUrl = `https://storage.googleapis.com/${bucket.name}/${filePath}`;
          }
        }

        const actualSize = parseInt(String(fileMetadata.size || nextSize), 10);
        const storageFile: StorageFile = {
          path: filePath,
          downloadUrl,
          metadata: {
            contentType: fileMetadata.contentType || contentType,
            size: actualSize,
            timeCreated: fileMetadata.timeCreated || new Date().toISOString(),
            updated: fileMetadata.updated || new Date().toISOString(),
            customMetadata: this.sanitizeMetadata(fileMetadata.metadata || {}),
          },
        };

        logger.info('Document uploaded successfully', {
          userId,
          documentId,
          fileSize: storageFile.metadata.size,
        });

        const actualDelta = actualSize - previousSize;
        if (reservedBytes > 0) {
          await settleUserStorageReservation({
            userId,
            reservedBytes,
            actualBytes: Math.max(0, actualDelta),
          });
        } else if (actualDelta < 0) {
          await adjustUserStorageUsage({ userId, deltaBytes: actualDelta });
        }

        return storageFile;
      } catch (error) {
        if (reservedBytes > 0) {
          await releaseUserStorageReservation({ userId, reservedBytes }).catch(() => undefined);
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof UsageLimitError) {
        throw error;
      }
      logger.error('Failed to upload document', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to upload document: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Retrieve document content from Firebase Storage
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   * @returns The markdown content as string
   */
  static async getDocumentContent(userId: string, documentId: string): Promise<string> {
    const result = await this.getDocumentContentWithFormat(userId, documentId);
    return result.content;
  }

  static async getDocumentContentWithFormat(
    userId: string,
    documentId: string,
    hint?: { storagePath?: string; contentFormat?: DocumentContentFormat }
  ): Promise<IDocumentContentResult> {
    try {
      const bucket = this.getBucket();
      const candidatePaths: Array<{ path: string; format: DocumentContentFormat }> = [];

      if (hint?.storagePath) {
        candidatePaths.push({
          path: hint.storagePath,
          format: resolveDocumentContentFormat(hint.contentFormat),
        });
      } else if (hint?.contentFormat === 'html') {
        candidatePaths.push({
          path: buildDocumentHtmlStoragePath(userId, documentId),
          format: 'html',
        });
      } else if (hint?.contentFormat === 'markdown') {
        candidatePaths.push({
          path: buildDocumentMarkdownStoragePath(userId, documentId),
          format: 'markdown',
        });
      } else {
        candidatePaths.push(
          { path: buildDocumentHtmlStoragePath(userId, documentId), format: 'html' },
          { path: buildDocumentMarkdownStoragePath(userId, documentId), format: 'markdown' }
        );
      }

      let lastError: unknown;
      for (const candidate of candidatePaths) {
        const file = bucket.file(candidate.path);
        logger.info('Retrieving document from Storage', {
          userId,
          documentId,
          filePath: candidate.path,
          contentFormat: candidate.format,
        });

        try {
          const [content] = await file.download();
          const contentString = content.toString('utf8');
          logger.info('Document retrieved successfully', {
            userId,
            documentId,
            contentLength: contentString.length,
            contentFormat: candidate.format,
          });
          return {
            content: contentString,
            contentFormat: candidate.format,
            storagePath: candidate.path,
          };
        } catch (downloadError: unknown) {
          lastError = downloadError;
          const errorCode =
            typeof downloadError === 'object' &&
            downloadError !== null &&
            'code' in downloadError
              ? (downloadError as { code?: number }).code
              : undefined;
          if (errorCode === 404) {
            continue;
          }
          throw downloadError;
        }
      }

      if (lastError) {
        throw lastError;
      }
      throw new Error('Document not found in storage');
    } catch (error) {
      logger.error('Failed to retrieve document', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to retrieve document: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Delete document from Firebase Storage
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   */
  static async deleteDocument(userId: string, documentId: string): Promise<void> {
    try {
      const bucket = this.getBucket();
      const paths = [
        buildDocumentHtmlStoragePath(userId, documentId),
        buildDocumentMarkdownStoragePath(userId, documentId),
      ];

      let deletedBytes = 0;
      try {
        for (const filePath of paths) {
          try {
            const file = bucket.file(filePath);
            const [exists] = await file.exists();
            if (!exists) continue;
            const [metadata] = await file.getMetadata();
            const sizeBytes = parseInt(String(metadata.size || '0'), 10);
            await file.delete();
            deletedBytes += sizeBytes;
            logger.info('Document body deleted from Storage', {
              userId,
              documentId,
              filePath,
            });
          } catch (error) {
            if (
              typeof error !== 'object' ||
              error === null ||
              !('code' in error) ||
              error.code !== 404
            )
              throw error;
          }
        }
      } finally {
        if (deletedBytes > 0) {
          await adjustUserStorageUsage({ userId, deltaBytes: -deletedBytes });
        }
      }
    } catch (error) {
      logger.error('Failed to delete document from storage', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to delete document: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Generate a signed download URL for a document
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   * @param expiresInMinutes - URL expiration time in minutes (default: 60)
   * @returns Signed download URL
   */
  static async getDownloadUrl(
    userId: string,
    documentId: string,
    expiresInMinutes = 60,
    contentFormat?: DocumentContentFormat
  ): Promise<string> {
    try {
      const bucket = this.getBucket();
      const resolved = await this.getDocumentContentWithFormat(userId, documentId, {
        contentFormat,
      });
      const file = bucket.file(resolved.storagePath);

      logger.info('Generating download URL', {
        userId,
        documentId,
        expiresInMinutes,
      });

      // Check if file exists
      const [exists] = await file.exists();
      if (!exists) {
        throw new Error('Document not found in storage');
      }

      // Generate signed URL
      const [downloadUrl] = await file.getSignedUrl({
        action: 'read',
        expires: Date.now() + expiresInMinutes * 60 * 1000,
      });

      logger.info('Download URL generated successfully', { userId, documentId });
      return downloadUrl;
    } catch (error) {
      logger.error('Failed to generate download URL', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to generate download URL: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get document metadata from Storage (without downloading content)
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   * @returns Storage metadata
   */
  static async getDocumentMetadata(userId: string, documentId: string): Promise<StorageMetadata> {
    try {
      const bucket = this.getBucket();
      const filePath = `users/${userId}/documents/${documentId}/content.md`;
      const file = bucket.file(filePath);

      logger.info('Retrieving document metadata', {
        userId,
        documentId,
        filePath,
      });

      // Check if file exists
      const [exists] = await file.exists();
      if (!exists) {
        throw new Error('Document not found in storage');
      }

      // Get metadata
      const [metadata] = await file.getMetadata();

      const storageMetadata: StorageMetadata = {
        contentType: metadata.contentType || 'text/markdown',
        size: parseInt(String(metadata.size || '0'), 10),
        timeCreated: metadata.timeCreated || new Date().toISOString(),
        updated: metadata.updated || new Date().toISOString(),
        customMetadata: this.sanitizeMetadata(metadata.metadata || {}),
      };

      logger.info('Document metadata retrieved successfully', {
        userId,
        documentId,
        size: storageMetadata.size,
      });

      return storageMetadata;
    } catch (error) {
      logger.error('Failed to retrieve document metadata', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to retrieve document metadata: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Update document content in Storage
   * @param userId - The authenticated user's ID
   * @param documentId - The document identifier
   * @param newContent - The new markdown content
   * @param updateMetadata - Optional metadata updates
   * @returns Updated storage file information
   */
  static async updateDocument(
    userId: string,
    documentId: string,
    newContent: string,
    updateMetadata?: Partial<DocumentMetadata>
  ): Promise<StorageFile> {
    try {
      // Get current metadata from Firestore to merge with updates
      const docRef = FirestorePaths.document(userId, documentId);
      const docSnap = await docRef.get();
      
      if (!docSnap.exists) {
        throw new Error('Document not found in database');
      }

      const currentDoc = docSnap.data() as Document;
      const contentFormat = resolveDocumentContentFormat(currentDoc.contentFormat);

      const mergedMetadata: DocumentMetadata = {
        title: updateMetadata?.title || currentDoc.title,
        sourceType: currentDoc.sourceType,
        wordCount:
          updateMetadata?.wordCount ??
          countWordsFromContent(newContent, contentFormat),
        createdAt: this.toDate(currentDoc.createdAt),
        updatedAt: new Date(),
      };

      const storageFile = await this.uploadDocument(
        userId,
        documentId,
        newContent,
        mergedMetadata,
        { contentFormat }
      );

      logger.info('Document updated successfully', { userId, documentId });
      return storageFile;
    } catch (error) {
      logger.error('Failed to update document', {
        userId,
        documentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to update document: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Validate document content before storage
   * @param content - The content to validate
   * @returns true if valid, throws error if invalid
   */
  static validateDocumentContent(content: string): boolean {
    if (!content || content.trim().length === 0) {
      throw new Error('Document content cannot be empty');
    }

    const contentSize = Buffer.byteLength(content, 'utf8');
    if (contentSize > MAX_DOCUMENT_CONTENT_BYTES) {
      throw new Error('Document content exceeds maximum size of 5MB');
    }

    // Additional content validation can be added here
    // For example, check for malicious content, validate markdown syntax, etc.

    return true;
  }

  /**
   * Count words in text content
   * @param content - The text content
   * @returns Word count
   */
  private static countWords(content: string): number {
    return content
      .trim()
      .replace(/\s+/g, ' ')
      .split(' ')
      .filter(word => word.length > 0).length;
  }

  /**
   * Sanitize Firebase metadata to ensure all values are strings
   * @param metadata - Raw Firebase metadata
   * @returns Sanitized metadata with string values only
   */
  private static sanitizeMetadata(metadata: { [key: string]: string | number | boolean }): Record<string, string> {
    const sanitized: Record<string, string> = {};
    for (const [key, value] of Object.entries(metadata)) {
      sanitized[key] = String(value);
    }
    return sanitized;
  }

  /**
   * Convert Date or Timestamp to Date
   * @param dateValue - Date or Firestore Timestamp
   * @returns Date object
   */
  private static toDate(dateValue: Date | { toDate(): Date }): Date {
    if (dateValue instanceof Date) {
      return dateValue;
    }
    return dateValue.toDate();
  }

  /**
   * Clean up orphaned files (utility function for maintenance)
   * @param userId - The user ID to clean up files for
   * @param validDocumentIds - Array of valid document IDs from Firestore
   */
  static async cleanupOrphanedFiles(userId: string, validDocumentIds: string[]): Promise<void> {
    try {
      const bucket = this.getBucket();
      const userFolder = `users/${userId}/documents/`;
      
      const [files] = await bucket.getFiles({
        prefix: userFolder,
      });

      const orphanedFiles = files.filter(file => {
        const pathParts = file.name.split('/');
        if (pathParts.length < 4) return false; // Invalid path structure
        
        const documentId = pathParts[3]; // users/{userId}/documents/{documentId}/...
        return !validDocumentIds.includes(documentId);
      });

      if (orphanedFiles.length > 0) {
        logger.info(`Found ${orphanedFiles.length} orphaned files for user ${userId}`);
        
        // Delete orphaned files
        await Promise.all(
          orphanedFiles.map(async file => {
            await file.delete();
            logger.info(`Deleted orphaned file: ${file.name}`);
          })
        );
      }
    } catch (error) {
      logger.error('Failed to cleanup orphaned files', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(`Failed to cleanup orphaned files: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}