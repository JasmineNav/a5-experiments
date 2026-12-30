import { buildExports } from './session.js';

const bankInfo = bank => ({ key: bank.key, bankId: bank.bankId, title: bank.title, count: bank.questions.length });

export function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('a5-mh-pilot', 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (!oldVersion) {
        request.result.createObjectStore('banks', { keyPath: 'key' });
        request.result.createObjectStore('sessions', { keyPath: 'id' });
      }
      const meta = request.result.createObjectStore('bank_info', { keyPath: 'key' });
      if (oldVersion === 1) {
        const lookup = request.transaction.objectStore('banks').openCursor();
        lookup.onsuccess = () => {
          const cursor = lookup.result;
          if (cursor) { meta.add(bankInfo(cursor.value)); cursor.continue(); }
        };
      }
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('本地记录被其他页面占用，请关闭其他控制台后重试。'));
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

function read(db, store, key) {
  return new Promise((resolve, reject) => {
    const object = db.transaction(store).objectStore(store);
    const request = key === undefined ? object.getAll() : object.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const getBank = (db, key) => read(db, 'banks', key);
export const getSession = (db, id) => read(db, 'sessions', id);
export const listBanks = db => read(db, 'bank_info');

export function listSessions(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions').objectStore('sessions').openCursor();
    const records = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(records); return; }
      const value = cursor.value;
      records.push({ id: value.id, startedAt: value.startedAt, participantId: value.participantId, routeId: value.routeId, status: value.status });
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
}

export function saveBank(db, bank) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['banks', 'bank_info'], 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.objectStore('banks').add(bank);
    tx.objectStore('bank_info').add(bankInfo(bank));
  });
}

export function saveSession(db, session, expectedRevision = 0) {
  const record = { ...session, revision: expectedRevision + 1, exports: session.status === 'finished' ? buildExports(session) : null };
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('sessions');
    const lookup = store.get(record.id);
    let conflict = false;
    lookup.onsuccess = () => {
      if ((lookup.result?.revision ?? 0) !== expectedRevision) { conflict = true; tx.abort(); }
      else store.put(record);
    };
    tx.oncomplete = () => resolve(record);
    tx.onabort = () => reject(conflict ? new Error('此任务已在另一个页面更改。请关闭重复页面，再从本机记录重新打开。') : tx.error);
  });
}
