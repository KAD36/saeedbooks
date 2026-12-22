const DB_NAME = 'fc_device_keystore';
const STORE_NAME = 'keys';
const KEY_ID = 'device_ecdsa_p256';

function bytesToBase64Url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomNonce() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function openKeyDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('المتصفح لا يدعم IndexedDB لتخزين مفتاح الجهاز.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح مخزن مفاتيح الجهاز.'));
  });
}

async function readStoredKeyRecord() {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(KEY_ID);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function writeStoredKeyRecord(record) {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record, KEY_ID);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function ensureDeviceIdentity() {
  if (!window.crypto?.subtle) {
    throw new Error('المتصفح لا يدعم WebCrypto لتأمين الجهاز.');
  }
  const existing = await readStoredKeyRecord();
  if (existing && existing.privateKey && existing.publicKeyJwk) {
    return existing;
  }
  // Private key is non-extractable (extractable: false) so it can never leave this device/browser
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const record = {
    privateKey: pair.privateKey,
    publicKeyJwk: {
      kty: publicKeyJwk.kty,
      crv: publicKeyJwk.crv,
      x: publicKeyJwk.x,
      y: publicKeyJwk.y,
    },
    createdAt: new Date().toISOString(),
  };
  await writeStoredKeyRecord(record);
  return record;
}

export async function signWithDeviceKey(message) {
  const existing = await readStoredKeyRecord();
  if (!existing || !existing.privateKey) {
    throw new Error('مفتاح هذا الجهاز غير موجود في المتصفح.');
  }
  const bytes = new TextEncoder().encode(String(message));
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    existing.privateKey,
    bytes
  );
  return bytesToBase64Url(sigBuf);
}

export async function signChallengeForInvite(challenge, inviteToken) {
  const record = await ensureDeviceIdentity();
  const signature = await signWithDeviceKey(`${challenge}:${inviteToken}`);
  return {
    publicKeyJwk: record.publicKeyJwk,
    signature,
  };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function buildDeviceProofHeader(method, pathname, bodyText = '') {
  const ts = String(Date.now());
  const nonce = randomNonce();
  const bodyHash = await sha256Hex(bodyText);
  const payload = `${String(method).toUpperCase()}:${pathname}:${ts}:${nonce}:${bodyHash}`;
  const sig = await signWithDeviceKey(payload);
  return `${ts}.${nonce}.${sig}`;
}
