const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin, callerIsTeam } = require('./shared/verify-auth');

const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  // Otherwise the URL carries the checksum of an empty file.
  requestChecksumCalculation: 'WHEN_REQUIRED',
});

const MEETUP_POSTERS_BUCKET = process.env.MEETUP_POSTERS_BUCKET || 'awsug-meetup-posters';
const PROFILE_PHOTOS_BUCKET = process.env.PROFILE_PHOTOS_BUCKET || 'awsug-profile-photos';
const BADGE_IMAGES_BUCKET = process.env.BADGE_IMAGES_BUCKET || 'awsug-badge-images';
const CLOUDFRONT_PROFILE_PHOTOS = process.env.CLOUDFRONT_PROFILE_PHOTOS_DOMAIN || '';
const CLOUDFRONT_MEETUP_POSTERS = process.env.CLOUDFRONT_MEETUP_POSTERS_DOMAIN || '';

const PHOTOS = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
// An SVG can hold scripts, so only the team may upload them.
const IMAGES = [...PHOTOS, 'image/svg+xml'];
const DOCUMENTS = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'application/octet-stream',
];
const MB = 1024 * 1024;

// Where each kind of upload goes, who may send it, and what it may be. Files a
// member sends are stored under their id, so nobody can overwrite or later
// delete someone else's.
const FOLDERS = {
  'profile-photos': { who: 'member', bucket: PROFILE_PHOTOS_BUCKET, folder: 'profiles', types: PHOTOS, maxMB: 10, cdn: CLOUDFRONT_PROFILE_PHOTOS },
  'college-logos': { who: 'member', bucket: PROFILE_PHOTOS_BUCKET, folder: 'college-documents', types: [...PHOTOS, ...DOCUMENTS], maxMB: 25 },
  'cloud-club-files': { who: 'member', bucket: PROFILE_PHOTOS_BUCKET, folder: 'cloud-club-documents', types: [...PHOTOS, ...DOCUMENTS], maxMB: 25 },
  'cloud-club-logos': { who: 'admin', bucket: PROFILE_PHOTOS_BUCKET, folder: 'cloud-club-logos', types: IMAGES, maxMB: 10 },
  'submission-files': { who: 'member', bucket: MEETUP_POSTERS_BUCKET, folder: 'submissions', types: [...PHOTOS, ...DOCUMENTS], maxMB: 25 },
  'aws-events-proofs': { who: 'member', bucket: MEETUP_POSTERS_BUCKET, folder: 'event-proofs', types: PHOTOS, maxMB: 10 },
  'spotlight-images': { who: 'member', bucket: MEETUP_POSTERS_BUCKET, folder: 'spotlight-images', types: [...PHOTOS, ...DOCUMENTS], maxMB: 25 },
  'meetup-posters': { who: 'team', bucket: MEETUP_POSTERS_BUCKET, folder: 'posters', types: IMAGES, maxMB: 10, cdn: CLOUDFRONT_MEETUP_POSTERS },
  'meetup-photos': { who: 'team', bucket: MEETUP_POSTERS_BUCKET, folder: 'event-photos', types: IMAGES, maxMB: 25 },
  'meetup-reports': { who: 'team', bucket: MEETUP_POSTERS_BUCKET, folder: 'event-reports', types: [...IMAGES, ...DOCUMENTS], maxMB: 50 },
  'badge-images': { who: 'admin', bucket: BADGE_IMAGES_BUCKET, folder: 'badge-images', types: IMAGES, maxMB: 10 },
  'store-email-images': { who: 'admin', bucket: MEETUP_POSTERS_BUCKET, folder: 'store-email-images', types: IMAGES, maxMB: 10, cdn: CLOUDFRONT_MEETUP_POSTERS },
  'achievement-images': { who: 'admin', bucket: MEETUP_POSTERS_BUCKET, folder: 'achievement-images', types: IMAGES, maxMB: 10 },
};

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};
const respond = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod, event.path || event.resource);
  if (event.httpMethod === 'OPTIONS') return respond(200, {});

  try {
    const body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
    const { fileName, contentType, fileSize } = body;
    let { bucketType = 'meetup-posters' } = body;
    if (!fileName || !contentType) return respond(400, { error: 'Missing required fields: fileName, contentType' });

    // Pages used to send members' own files here too, along with the social
    // media team's pictures.
    if (bucketType === 'meetup-posters' && !(await callerIsTeam(event))) bucketType = 'submission-files';
    const rule = Object.hasOwn(FOLDERS, bucketType) ? FOLDERS[bucketType] : null;
    if (!rule) return respond(400, { error: 'Unknown upload folder.' });
    if (rule.who === 'admin' && !(await callerIsAdmin(event))) return respond(403, { error: 'Only organisers can upload these.' });
    if (rule.who === 'team' && !(await callerIsTeam(event))) return respond(403, { error: 'Only organisers and volunteers can upload these.' });

    const type = String(contentType).toLowerCase();
    const types = rule.who === 'member' && (await callerIsAdmin(event)) ? [...rule.types, 'image/svg+xml'] : rule.types;
    if (!types.includes(type)) return respond(400, { error: `This type of file can't be uploaded here. Allowed: ${types.join(', ')}` });

    if (!Number.isInteger(fileSize) || fileSize <= 0) {
      return respond(400, { error: 'Please refresh the page, then upload the file again.' });
    }
    if (fileSize > rule.maxMB * MB) return respond(400, { error: `The file is too large. The limit is ${rule.maxMB} MB.` });

    const safeName = String(fileName).replace(/[^a-zA-Z0-9.-]/g, '_').slice(-100);
    const key = `${rule.folder}/${rule.who === 'member' ? `${callerId(event)}/` : ''}${Date.now()}-${safeName}`;

    // The type and size are part of the signature, so S3 refuses anything else.
    const command = new PutObjectCommand({
      Bucket: rule.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: fileSize,
      CacheControl: 'public, max-age=31536000, immutable',
    });
    const presignedUrl = await getSignedUrl(s3Client, command, {
      expiresIn: 300,
      signableHeaders: new Set(['host', 'content-type', 'content-length']),
    });
    const publicUrl = rule.cdn
      ? `https://${rule.cdn}/${key}`
      : `https://${rule.bucket}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
    return respond(200, { presignedUrl, publicUrl, key, bucket: rule.bucket });
  } catch (error) {
    console.error('Error:', error);
    return respond(500, { error: 'Internal server error' });
  }
};

exports.handler = withAccess('s3-upload', handleRequest);
