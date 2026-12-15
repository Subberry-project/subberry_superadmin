import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getFunctions } from 'firebase/functions'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const databaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID
const region = import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION

if (![...Object.values(firebaseConfig), databaseId, region].every(value => value?.trim())) {
  throw new Error('Missing Firebase configuration. Set the variables listed in .env.example and restart Vite.')
}

const app = initializeApp(firebaseConfig)

export const auth = getAuth(app)
export const db = getFirestore(app, databaseId)
export const functions = getFunctions(app, region)
