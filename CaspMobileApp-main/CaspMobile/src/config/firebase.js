import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  getReactNativePersistence,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import ReactNativeAsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
 apiKey: "AIzaSyAgx4nGiOAK_R4SrPPj20cQtTVeQrflP8A",
  authDomain: "caspmobile-e022b.firebaseapp.com",
  projectId: "caspmobile-e022b",
  storageBucket: "caspmobile-e022b.firebasestorage.app",
  messagingSenderId: "843034044629",
  appId: "1:843034044629:web:008dc1062e5d8b40ee1a5c",
  measurementId: "G-Z27M921124"
};

const app = initializeApp(firebaseConfig);
export const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(ReactNativeAsyncStorage),
});

export const signInWithFirebase = (email, password) =>
  signInWithEmailAndPassword(auth, email, password);

export const signOutFirebase = () => signOut(auth);

export default app;
