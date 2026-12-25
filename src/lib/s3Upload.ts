import { callApi } from './api';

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

/** Upload a file and return its public address. */
export async function uploadFileToS3(file: File, bucketType: UploadFolder = 'meetup-posters'): Promise<string> {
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
