import { callApi } from './api';
import { preparePhoto } from './preparePhoto';

export interface PresignedUrlResponse {
  presignedUrl: string;
  publicUrl: string;
  key: string;
  bucket: string;
}

/** Where a file goes. The API decides who may use each and which files it takes. */
export type UploadFolder =
  | 'meetup-posters' | 'aws-events-proofs' | 'profile-photos' | 'college-logos' | 'meetup-photos' | 'meetup-reports'
  | 'cloud-club-logos' | 'cloud-club-files' | 'spotlight-images' | 'badge-images' | 'store-email-images'
  | 'achievement-images' | 'submission-files';

/**
 * Folders that take pictures, and how large those need to be. Files members
 * hand in as work can be of any kind, so those are kept exactly as they are.
 */
const PHOTO_SIZES: Partial<Record<UploadFolder, { maxEdge: number; keepTransparency?: boolean }>> = {
  'profile-photos': { maxEdge: 512 },
  'spotlight-images': { maxEdge: 1600 },
  'meetup-posters': { maxEdge: 1600, keepTransparency: true },
  'meetup-photos': { maxEdge: 2000 },
  'achievement-images': { maxEdge: 1600, keepTransparency: true },
  'cloud-club-logos': { maxEdge: 512, keepTransparency: true },
  'college-logos': { maxEdge: 512, keepTransparency: true },
  'badge-images': { maxEdge: 1600, keepTransparency: true },
  'store-email-images': { maxEdge: 1600, keepTransparency: true },
  'aws-events-proofs': { maxEdge: 2400 },
};

/** Upload a file and return its public address. Throws a message to show if it can't be used. */
export async function uploadFileToS3(original: File, bucketType: UploadFolder = 'meetup-posters'): Promise<string> {
  const size = PHOTO_SIZES[bucketType];
  const file = size ? await preparePhoto(original, size) : original;
  // The type and size are part of the signed address, so the upload itself
  // must send the same ones. Browsers leave the type empty when unknown.
  const contentType = file.type || 'application/octet-stream';
  const { presignedUrl, publicUrl } = await callApi<PresignedUrlResponse>('/upload', {
    method: 'POST',
    body: JSON.stringify({ fileName: file.name, contentType, fileSize: file.size, bucketType }),
  });
  const response = await fetch(presignedUrl, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
  if (!response.ok) throw new Error(`Upload failed (${response.status}). Please try again.`);
  return publicUrl;
}
