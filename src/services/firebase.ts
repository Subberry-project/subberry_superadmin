import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getFunctions } from 'firebase/functions'

// Replace these placeholders with the configuration for your Firebase web app.
const firebaseConfig = {
  apiKey: "AIzaSyCxRq2n87FlHIxEWttCxSByxcN8VUnCRwE",
  authDomain: "my-first-flutter-app-26c8e.firebaseapp.com",
  projectId: "my-first-flutter-app-26c8e",
  storageBucket: "my-first-flutter-app-26c8e.firebasestorage.app",
  messagingSenderId: "720531210280",
  appId: "1:720531210280:web:17d430aa271cfd9b8cb51d",
}

const app = initializeApp(firebaseConfig)

export const auth = getAuth(app)
export const db = getFirestore(app, 'subberry-mumbai')
export const functions = getFunctions(app, 'asia-south1')
