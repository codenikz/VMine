import { initializeApp, getApps, getApp } from "firebase/app";
import { initializeAuth, getAuth, getReactNativePersistence } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { getStorage } from "firebase/storage";
import AsyncStorage from "@react-native-async-storage/async-storage";

const firebaseConfig = {
  apiKey: "AIzaSyDzJd46pMmmm0zSvOlWdfwNrVb78Js1wjY",
  authDomain: "vmine-4f2e9.firebaseapp.com",
  databaseURL: "https://vmine-4f2e9-default-rtdb.firebaseio.com",
  projectId: "vmine-4f2e9",
  storageBucket: "vmine-4f2e9.firebasestorage.app",
  messagingSenderId: "980311916417",
  appId: "1:980311916417:web:8837c05d4c757582ccb280",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

let authInstance;
try {
  authInstance = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch {
  authInstance = getAuth(app); // na-initialize na (hal. fast refresh)
}

export const auth = authInstance;
export const database = getDatabase(app);
export const storage = getStorage(app);