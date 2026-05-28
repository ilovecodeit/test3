import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { 
  getFirestore, 
  collection, 
  doc, 
  setDoc, 
  getDocs, 
  deleteDoc, 
  query, 
  where,
  getDocFromServer
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { WorkoutLog } from './types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth();

// Test connection on boot to satisfy getFromServer constraint in SKILL.md
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. The client is offline.");
    }
  }
}
testConnection();

// Error handler conforming to FirestoreErrorInfo in SKILL.md
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Generate / retrieve a stable device ID to isolate different guest users safely in single-view
export function getOrCreateDeviceId(): string {
  let deviceId = localStorage.getItem('today_workout_device_id');
  if (!deviceId) {
    deviceId = `dev-${Math.random().toString(36).substring(2, 11)}-${Date.now()}`;
    localStorage.setItem('today_workout_device_id', deviceId);
  }
  return deviceId;
}

// Save a completed workout log to Firestore and remove duplicates with same date and title
export async function saveWorkoutLogToFirebase(log: WorkoutLog): Promise<void> {
  const path = `workout_logs`;
  try {
    // Query by deviceId to find existing records for this user safely without complex index requirements
    const q = query(collection(db, path), where('deviceId', '==', log.deviceId));
    const querySnapshot = await getDocs(q);
    const deletePromises: Promise<void>[] = [];
    
    querySnapshot.forEach((docSnap) => {
      const data = docSnap.data();
      // If same date and title, and it is a different record ID, mark for deletion
      if (data.dateString === log.dateString && data.title === log.title && docSnap.id !== log.id) {
        deletePromises.push(deleteDoc(doc(db, path, docSnap.id)));
      }
    });

    if (deletePromises.length > 0) {
      await Promise.all(deletePromises);
      console.log(`Deduplicated on save: Cleaned up ${deletePromises.length} older existing record(s) from Firestore.`);
    }

    const docRef = doc(db, path, log.id);
    await setDoc(docRef, log);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/${log.id}`);
  }
}

// Get completed workout logs from Firestore for the specific device, and automatically purge duplicates
export async function fetchWorkoutLogsFromFirebase(deviceId: string): Promise<WorkoutLog[]> {
  const path = `workout_logs`;
  try {
    const q = query(collection(db, path), where('deviceId', '==', deviceId));
    const querySnapshot = await getDocs(q);
    const logs: WorkoutLog[] = [];
    querySnapshot.forEach((doc) => {
      logs.push(doc.data() as WorkoutLog);
    });

    // Group logs by dateString + title to find any duplicates
    const groups: { [key: string]: WorkoutLog[] } = {};
    for (const log of logs) {
      const key = `${log.dateString}_${log.title}`;
      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(log);
    }

    const uniqueLogs: WorkoutLog[] = [];
    const deletePromises: Promise<void>[] = [];

    for (const key in groups) {
      const group = groups[key];
      if (group.length > 1) {
        // Sort descending by timestamp (highest timestamp = latest)
        group.sort((a, b) => b.timestamp - a.timestamp);
        uniqueLogs.push(group[0]); // Keep the latest log as primary

        const duplicates = group.slice(1);
        for (const duplicate of duplicates) {
          deletePromises.push(deleteDoc(doc(db, path, duplicate.id)));
        }
      } else {
        uniqueLogs.push(group[0]);
      }
    }

    if (deletePromises.length > 0) {
      await Promise.all(deletePromises);
      console.log(`Deduplicated on fetch: Cleaned up ${deletePromises.length} older duplicate record(s) from Firestore.`);
    }

    uniqueLogs.sort((a, b) => b.timestamp - a.timestamp);
    return uniqueLogs;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

// Delete a single workout log from Firestore
export async function deleteWorkoutLogFromFirebase(logId: string): Promise<void> {
  const path = `workout_logs`;
  try {
    await deleteDoc(doc(db, path, logId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${path}/${logId}`);
  }
}

// Clear ALL completed workout logs in the database completely
export async function clearAllWorkoutLogsFromFirebase(): Promise<void> {
  const path = `workout_logs`;
  try {
    const qSnapshot = await getDocs(collection(db, path));
    for (const docSnap of qSnapshot.docs) {
      await deleteDoc(doc(db, path, docSnap.id));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Scan the entire database collection and resolve any duplicates globally (across all users)
export async function cleanseAllDatabaseDuplicates(): Promise<void> {
  const path = `workout_logs`;
  try {
    const qSnapshot = await getDocs(collection(db, path));
    const allLogs: WorkoutLog[] = [];
    qSnapshot.forEach((docSnap) => {
      allLogs.push(docSnap.data() as WorkoutLog);
    });

    // Group by deviceId_dateString_title to find user-specific duplicates
    const groups: { [key: string]: WorkoutLog[] } = {};
    for (const log of allLogs) {
      const devId = log.deviceId || "unknown-device";
      const key = `${devId}_${log.dateString}_${log.title}`;
      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(log);
    }

    const deletePromises: Promise<void>[] = [];
    for (const key in groups) {
      const group = groups[key];
      if (group.length > 1) {
        group.sort((a, b) => b.timestamp - a.timestamp);
        const duplicates = group.slice(1);
        for (const duplicate of duplicates) {
          deletePromises.push(deleteDoc(doc(db, path, duplicate.id)));
        }
      }
    }

    if (deletePromises.length > 0) {
      await Promise.all(deletePromises);
      console.log(`Global Database Cleanse: Cleared ${deletePromises.length} pre-existing duplicate logs from database.`);
    }
  } catch (error) {
    console.error("Failed to cleanse database duplicates globally:", error);
  }
}
