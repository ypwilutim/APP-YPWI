const fs = require('fs');
const path = require('path');
const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

// Dokumen SPMB umum -> Garage (S3-kompatibel lokal)
const GARAGE_DOC_TYPES = ['kk', 'akta', 'ijazah', 'rapor', 'ktp'];
// Foto & bukti transfer -> tetap di penyimpanan lama (cloud/lokal eksisting)
const CLOUD_DOC_TYPES = ['foto', 'bukti_pembayaran'];

function resolveStorageTarget(docType) {
  const isCloud = CLOUD_DOC_TYPES.includes(docType);
  return {
    docType,
    provider: isCloud ? 'cloud' : 'garage',
  };
}

function isGarageDoc(docType) {
  return GARAGE_DOC_TYPES.includes(docType);
}

function isCloudDoc(docType) {
  return CLOUD_DOC_TYPES.includes(docType);
}

// S3Client dibuka secara lazy saat pertama kali dipanggil (setelah dotenv dimuat),
// bukan di module scope, sehingga tidak akan cache client kosong saat startup.
let s3Client = null;
function getS3Client() {
  const BUCKET = process.env.S3_BUCKET || 'spmb-ypwi';
  const REGION = process.env.S3_REGION || 'garage';
  const ENDPOINT = process.env.S3_ENDPOINT || 'https://s3.ypwilutim.com';
  const FORCE_PATH_STYLE = process.env.S3_FORCE_PATH_STYLE === 'true';
  const ACCESS_KEY = process.env.S3_ACCESS_KEY_ID;
  const SECRET_KEY = process.env.S3_SECRET_ACCESS_KEY;

  if (!ACCESS_KEY || !SECRET_KEY) return null;
  if (!s3Client) {
    s3Client = new S3Client({
      endpoint: ENDPOINT,
      region: REGION,
      forcePathStyle: FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: ACCESS_KEY,
        secretAccessKey: SECRET_KEY,
      },
    });
  }
  return s3Client;
}

function currentBucket() {
  return process.env.S3_BUCKET || 'spmb-ypwi';
}

function sanitizeFileName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
}

function getExt(filename) {
  return path.extname(filename || '').toLowerCase();
}

function buildObjectKey(tahun, noPendaftaran, docType, originalName) {
  const year = tahun || new Date().getFullYear();
  const safeDoc = sanitizeFileName(docType);
  const safeExt = getExt(originalName) || '.bin';
  const ts = Date.now();
  return `spmb/${year}/${noPendaftaran}/${safeDoc}-${ts}${safeExt}`;
}

function formatAwsError(err) {
  const parts = [];
  if (err && err.code) parts.push(`code=${err.code}`);
  if (err && err.name) parts.push(`name=${err.name}`);
  if (err && err.message) parts.push(`message=${err.message}`);
  if (err && err.$metadata) {
    if (err.$metadata.httpStatusCode) parts.push(`httpStatusCode=${err.$metadata.httpStatusCode}`);
    if (err.$metadata.requestId) parts.push(`requestId=${err.$metadata.requestId}`);
    if (err.$metadata.attempts !== undefined) parts.push(`attempts=${err.$metadata.attempts}`);
  }
  if (err && err.cause) {
    if (err.cause.code) parts.push(`cause.code=${err.cause.code}`);
    if (err.cause.message) parts.push(`cause.message=${err.cause.message}`);
    if (err.cause.errno) parts.push(`cause.errno=${err.cause.errno}`);
  }
  return parts.length ? parts.join(' | ') : String(err);
}

async function uploadToGarage({ buffer, objectKey, mimeType }) {
  const client = getS3Client();
  if (!client) {
    throw new Error('Garage S3 client tidak dikonfigurasi (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY kosong)');
  }
  const cmd = new PutObjectCommand({
    Bucket: currentBucket(),
    Key: objectKey,
    Body: buffer,
    ContentType: mimeType || 'application/octet-stream',
  });
  try {
    await client.send(cmd);
  } catch (err) {
    console.error('[GARAGE PUT] gagal:', formatAwsError(err));
    throw err;
  }
  return { bucket: currentBucket(), object_key: objectKey };
}

async function deleteFromGarage(objectKey) {
  const client = getS3Client();
  if (!client) {
    throw new Error('Garage S3 client tidak dikonfigurasi');
  }
  const cmd = new DeleteObjectCommand({ Bucket: currentBucket(), Key: objectKey });
  try {
    await client.send(cmd);
  } catch (err) {
    console.error('[GARAGE DELETE] gagal:', formatAwsError(err));
    throw err;
  }
  return { deleted: true, object_key: objectKey };
}

async function getGaragePresignedUrl(objectKey, expiresIn = 300) {
  const client = getS3Client();
  if (!client) {
    throw new Error('Garage S3 client tidak dikonfigurasi');
  }
  const cmd = new GetObjectCommand({ Bucket: currentBucket(), Key: objectKey });
  return getSignedUrl(client, cmd, { expiresIn });
}

function buildStorageMeta({ provider, bucket, object_key, url, mime_type, size }) {
  return {
    storage_provider: provider,
    bucket: bucket || null,
    object_key: object_key || null,
    url: url || null,
    mime_type: mime_type || null,
    size: size || null,
    uploaded_at: new Date().toISOString(),
  };
}

module.exports = {
  resolveStorageTarget,
  isGarageDoc,
  isCloudDoc,
  CLOUD_DOC_TYPES,
  GARAGE_DOC_TYPES,
  getS3Client,
  currentBucket,
  sanitizeFileName,
  getExt,
  buildObjectKey,
  uploadToGarage,
  deleteFromGarage,
  getGaragePresignedUrl,
  buildStorageMeta,
};
