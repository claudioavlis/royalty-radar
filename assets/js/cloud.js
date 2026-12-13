// ═══════════════════════════════════════════════════
// Royalty Radar — NUVEM (Firebase Authentication + Cloud Firestore)
//
// Usa o projeto Firebase "trilha-da-saude" (mesma conta de login), mas é um sistema separado.
// Estrutura no Firestore (só o dono da conta lê/grava — regras no repositório trilha-da-saude):
//   users/{uid}/kdp/meta           → { v: JSON, n, t }   preferências, câmbio, uploads, aba Resumo
//   users/{uid}/kdp/m_AAAA-MM      → { v: JSON, n, t }   vendas + KENP do mês
//   users/{uid}/kdp/<doc>~{i}      → { v: continuação }  (só se o JSON passar de CHUNK)
// ═══════════════════════════════════════════════════
import {
  initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, signOut, updateProfile, connectAuthEmulator, GoogleAuthProvider, signInWithPopup,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  doc, collection, onSnapshot, writeBatch, serverTimestamp, connectFirestoreEmulator
} from '../vendor/firebase-13.4.0.js';

const CHUNK = 300000;            // caracteres por documento (limite do Firestore é 1 MiB)
const cfg = window.FIREBASE_CONFIG || {};
const configured = !!(cfg.apiKey && cfg.projectId && !String(cfg.apiKey).startsWith('COLE_'));
const params = new URLSearchParams(location.search);
const useEmulator = params.has('emu') && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

let app, auth, db, unsub = null, uid = null;
let known = {};                  // docKey → texto JSON que sabemos estar na nuvem
let partsCount = {};             // docKey → nº de partes
let firstDone = false;

const Cloud = {
  configured: configured || useEmulator,
  user: null,
  status: 'off',                 // off | loading | syncing | synced | offline | error
  async signIn(email, pass) { return signInWithEmailAndPassword(auth, email, pass); },
  async signUp(name, email, pass) {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    if (name) await updateProfile(cred.user, { displayName: name });
    return cred;
  },
  async signInGoogle() { return signInWithPopup(auth, new GoogleAuthProvider()); },
  async resetPassword(email) { return sendPasswordResetEmail(auth, email); },
  async signOut() { stop(); if (auth) await signOut(auth); },
  /**
   * Grava documentos. changes: { docKey: objeto | null }  (null apaga o documento)
   */
  async save(changes) {
    if (!uid) throw new Error('Sem login');
    // Monta a lista de operações e grava em lotes (limites do Firestore: 500 ops / ~10 MiB por lote)
    const ops = [];
    for (const [k, obj] of Object.entries(changes)) {
      const oldParts = partsCount[k] || 0;
      if (obj === null) {
        for (let i = 0; i < Math.max(1, oldParts); i++) ops.push({ del: true, key: i ? `${k}~${i}` : k, size: 1 });
        delete known[k]; delete partsCount[k];
        continue;
      }
      const txt = JSON.stringify(obj);
      if (known[k] === txt) continue;
      const parts = [];
      for (let i = 0; i < txt.length; i += CHUNK) parts.push(txt.slice(i, i + CHUNK));
      if (!parts.length) parts.push('');
      ops.push({ key: k, data: { v: parts[0], n: parts.length, t: serverTimestamp() }, size: parts[0].length });
      for (let i = 1; i < parts.length; i++) ops.push({ key: `${k}~${i}`, data: { v: parts[i] }, size: parts[i].length });
      for (let i = parts.length; i < oldParts; i++) ops.push({ del: true, key: `${k}~${i}`, size: 1 });
      known[k] = txt; partsCount[k] = parts.length;
    }
    if (!ops.length) return;
    setStatus('syncing');
    try {
      const batches = [];
      let cur = null, curOps = 0, curSize = 0;
      for (const op of ops) {
        if (!cur || curOps >= 400 || curSize + op.size > 6000000) {
          cur = writeBatch(db); batches.push(cur); curOps = 0; curSize = 0;
        }
        if (op.del) cur.delete(ref(op.key)); else cur.set(ref(op.key), op.data);
        curOps++; curSize += op.size;
      }
      const commits = batches.map((b) => b.commit());
      // Offline: o Firestore guarda no aparelho e envia quando a conexão voltar
      if (navigator.onLine) await Promise.all(commits);
      else Promise.all(commits).catch((e) => console.warn('sync', e));
      setStatus('synced');
    } catch (e) {
      console.error('Erro ao salvar na nuvem', e);
      known = {};
      setStatus('error');
      throw e;
    }
  },
};
window.KdpCloud = Cloud;

function ref(id) { return doc(db, 'users', uid, 'kdp', id); }

function setStatus(s) {
  if (s === 'synced' && !navigator.onLine) s = 'offline';
  Cloud.status = s;
  if (window.onKdpCloudStatus) window.onKdpCloudStatus(s);
}
window.addEventListener('online', () => { if (uid) setStatus('synced'); });
window.addEventListener('offline', () => { if (uid) setStatus('offline'); });

function userInfo(u) {
  if (!u) return null;
  return { uid: u.uid, email: u.email || '', name: u.displayName || (u.email ? u.email.split('@')[0] : 'Você') };
}

function assemble(snapshot) {
  const docs = {};
  snapshot.forEach((d) => { docs[d.id] = d.data(); });
  const out = {};
  for (const k of Object.keys(docs)) {
    if (k.includes('~')) continue;
    const main = docs[k];
    const n = main.n || 1;
    let txt = main.v || '';
    let complete = true;
    for (let i = 1; i < n; i++) {
      const part = docs[`${k}~${i}`];
      if (!part) { complete = false; break; }
      txt += part.v || '';
    }
    if (complete) out[k] = { txt, n };
  }
  return out;
}

function start(user) {
  stop();
  uid = user.uid;
  known = {}; partsCount = {}; firstDone = false;
  setStatus('loading');
  unsub = onSnapshot(collection(db, 'users', uid, 'kdp'), { includeMetadataChanges: true }, (snapshot) => {
    // Primeira carga: espera o servidor (se houver internet) para não confundir cache vazio com nuvem vazia
    if (!firstDone && snapshot.metadata.fromCache && navigator.onLine) return;
    if (snapshot.metadata.hasPendingWrites) return;     // é o nosso próprio envio voltando
    const remote = assemble(snapshot);
    let changed = !firstDone;
    const data = {};
    for (const [k, r] of Object.entries(remote)) {
      partsCount[k] = r.n;
      if (known[k] !== r.txt) { changed = true; known[k] = r.txt; }
      try { data[k] = JSON.parse(r.txt); } catch (e) { /* ignora documento corrompido */ }
    }
    for (const k of Object.keys(known)) {
      if (!remote[k]) { changed = true; delete known[k]; }
    }
    const initial = !firstDone;
    firstDone = true;
    setStatus(snapshot.metadata.fromCache ? 'offline' : 'synced');
    if (changed && window.onKdpCloudData) window.onKdpCloudData(data, initial);
  }, (err) => {
    console.error('Firestore', err);
    setStatus('error');
    if (window.onKdpCloudError) window.onKdpCloudError(err);
  });
}

function stop() {
  if (unsub) { unsub(); unsub = null; }
  uid = null; known = {}; partsCount = {};
  setStatus('off');
}

function boot() {
  if (!Cloud.configured) {
    if (window.onKdpCloudReady) window.onKdpCloudReady({ configured: false });
    return;
  }
  try {
    app = initializeApp(useEmulator && !configured
      ? { apiKey: 'demo-key', projectId: 'demo-trilha', authDomain: 'demo-trilha.firebaseapp.com', appId: 'demo' }
      : (useEmulator ? Object.assign({}, cfg, { projectId: 'demo-trilha' }) : cfg));
    auth = getAuth(app);
    auth.languageCode = 'pt';
    let cache;
    try { cache = persistentLocalCache({ tabManager: persistentMultipleTabManager() }); }
    catch (e) { cache = memoryLocalCache(); }
    db = initializeFirestore(app, { localCache: cache });
    if (useEmulator) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
  } catch (e) {
    console.error('Firebase init', e);
    if (window.onKdpCloudReady) window.onKdpCloudReady({ configured: false, error: e });
    return;
  }
  let first = true;
  onAuthStateChanged(auth, (user) => {
    Cloud.user = userInfo(user);
    if (first) { first = false; if (window.onKdpCloudReady) window.onKdpCloudReady({ configured: true }); }
    if (user) {
      if (window.onKdpCloudUser) window.onKdpCloudUser(Cloud.user);
      start(user);
    } else {
      stop();
      if (window.onKdpCloudSignedOut) window.onKdpCloudSignedOut();
    }
  });
}

boot();
