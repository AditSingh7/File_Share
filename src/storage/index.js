// storage/index.js — the one place that decides WHERE file bytes live.
// Everything else imports from here, so switching local <-> R2 is a single env var.
//
// Every driver exports: save, getDownloadUrl, remove, listKeys, resolveDownloadToken.
import { config } from '../config.js';

const driver = config.storageDriver === 'r2'
  ? await import('./r2.storage.js')     // loaded only when used: local dev needs no R2 keys
  : await import('./local.storage.js');

export const { save, getDownloadUrl, remove, listKeys, resolveDownloadToken } = driver;
export const usesLocalDownloads = config.storageDriver === 'local';
