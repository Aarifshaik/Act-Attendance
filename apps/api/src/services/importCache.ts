import crypto from 'node:crypto';
import type { ImportRowPreview } from '@markme/shared';
import { GoneError, NotFoundError } from '../utils/errors.js';

export interface CachedImportPreview {
  previewId: string;
  filename: string;
  rows: ImportRowPreview[];
  detectedRegions: string[];
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_CACHED_PREVIEWS = 20;

export class ImportPreviewCache {
  private readonly store = new Map<string, CachedImportPreview>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = DEFAULT_TTL_MS, maxEntries = MAX_CACHED_PREVIEWS) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  save(data: { filename: string; rows: ImportRowPreview[]; detectedRegions: string[] }): CachedImportPreview {
    const now = Date.now();
    this.evictExpired(now);

    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }

    const previewId = crypto.randomUUID();
    const entry: CachedImportPreview = {
      previewId,
      filename: data.filename,
      rows: data.rows,
      detectedRegions: data.detectedRegions,
      createdAt: now,
      expiresAt: now + this.ttlMs,
    };

    this.store.set(previewId, entry);
    return entry;
  }

  consume(previewId: string): CachedImportPreview {
    const entry = this.store.get(previewId);
    if (!entry) {
      throw new NotFoundError('Import preview not found or already used', 'PREVIEW_NOT_FOUND');
    }

    this.store.delete(previewId);
    if (Date.now() > entry.expiresAt) {
      throw new GoneError('Import preview has expired; please upload the file again', 'PREVIEW_EXPIRED');
    }

    return entry;
  }

  private evictExpired(now: number): void {
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }
}
