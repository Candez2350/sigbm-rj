export interface OfflineInventoryMutation {
  clientMutationId: string;
  inventoryId: string;
  assetId?: string;
  patrimonialNumberScanned: string;
  unitId: string;
  findingStatus: 'LOCALIZADO' | 'ACHADO' | 'EXTRAVIADO';
  conservationState: 'EXCELENTE' | 'BOM' | 'REGULAR' | 'PESSIMO';
  functionalCondition: 'EM_USO' | 'ARMAZENADO' | 'INSERVIVEL';
  justification?: string;
  photoBase64?: string;
  collectedAt: string;
  synced: boolean;
}

const DB_NAME = 'sigbm_rj_offline';
const STORE_NAME = 'inventory_mutations';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'clientMutationId' });
        store.createIndex('inventoryId', 'inventoryId', { unique: false });
        store.createIndex('synced', 'synced', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineMutation(item: OfflineInventoryMutation): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listOfflineMutations(inventoryId?: string): Promise<OfflineInventoryMutation[]> {
  const db = await openDb();
  const rows = await new Promise<OfflineInventoryMutation[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as OfflineInventoryMutation[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return inventoryId ? rows.filter((r) => r.inventoryId === inventoryId) : rows;
}

export async function markMutationsSynced(ids: string[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const id of ids) {
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as OfflineInventoryMutation | undefined;
        if (rec) {
          store.put({ ...rec, synced: true });
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
