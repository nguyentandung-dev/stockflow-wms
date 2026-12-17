import { createContext, useContext } from 'react'
import type { Profile } from './contracts'
type Value = { profile: Profile | null; failed: boolean; ready: boolean; accept: (p: Profile) => void; reload: () => Promise<Profile> }
export const ProfileContext = createContext<Value | null>(null)
export function useProfile() { const v = useContext(ProfileContext); if (!v) throw new Error('Missing profile provider'); return v }
