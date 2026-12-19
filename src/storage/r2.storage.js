// r2.storage.js — stores file bytes in Cloudflare R2 (production).
// Same functions as local.storage.js; storage/index.js picks one based on STORAGE_DRIVER.
//
// R2 speaks the S3 API, so we use the official AWS S3 SDK pointed at R2's endpoint.
// The bucket is PRIVATE: no object is ever publicly readable. Downloads use presigned URLs,
// links signed with our secret key that work for a short time and only for one object.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { create as contentDisposition } from 'content-disposition';
import { config } from '../config.js';

const { endpoint, accessKeyId, secretAccessKey, bucket, forcePathStyle } = config.r2;

const s3 = new S3Client({
  region: 'auto', // R2 has no regions; the SDK still requires a value
  endpoint,
  credentials: { accessKeyId, secretAccessKey },
  forcePathStyle,
});

/** Upload a temp file to R2, then delete the temp file. Returns the storage key. */
export async function save(tempPath) {
  const key = randomUUID();
  const { size } = await fsp.stat(tempPath);
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: fs.createReadStream(tempPath), // streamed: the file never sits fully in memory
    ContentLength: size,
    ContentType: 'application/octet-stream',
  }));
  await fsp.unlink(tempPath).catch(() => {});
  return key;
}

/**
 * A presigned GET URL, valid for config.downloadLinkTtlMs.
 * The response-* overrides are part of the signature, so they can't be tampered with:
 *  - attachment + original filename -> browser saves the file instead of rendering it
 *  - octet-stream                     -> never treated as HTML/script
 *  - no-store                         -> the shared PC's browser cache keeps no copy
 */
// { inline: true } is only ever passed for files whose CONTENT was verified as PDF: then the link
// opens in the browser's PDF viewer for presenting. It's served from R2's domain, not ours.
export async function getDownloadUrl(key, fileName, { inline = false } = {}) {
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: contentDisposition(fileName, { type: inline ? 'inline' : 'attachment' }),
      ResponseContentType: inline ? 'application/pdf' : 'application/octet-stream',
      ResponseCacheControl: 'no-store',
    }),
    { expiresIn: Math.ceil(config.downloadLinkTtlMs / 1000) },
  );
}

/** Delete an object. Deleting a missing key succeeds in S3/R2, so this is idempotent. */
export async function remove(key) {
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Every object as { key, modifiedAt } (paginated: R2 returns at most 1000 per call). */
export async function listKeys() {
  const objects = [];
  let ContinuationToken;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
    for (const obj of page.Contents ?? []) {
      objects.push({ key: obj.Key, modifiedAt: obj.LastModified.getTime() });
    }
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return objects;
}

/** R2 has its own signed links, so local download tokens don't exist here. */
export function resolveDownloadToken() {
  return null;
}
