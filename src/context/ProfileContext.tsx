/**
 * ProfileContext: holds editable personal details (name, email, phone).
 * Used by ProfileScreen (display) and EditPersonalDetailsScreen (edit).
 */

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { initializeDatabase } from '../database/db';
import { getLoggedInUser } from '../database/auth';

export type PersonalDetails = {
  name: string;
  email: string;
  phone: string;
};

export const DEFAULT_PERSONAL_DETAILS: PersonalDetails = {
  name: 'User',
  email: 'user@example.com',
  phone: '+1 (555) 000-0000',
};

const DEFAULT_DETAILS = DEFAULT_PERSONAL_DETAILS;

type ContextValue = {
  personalDetails: PersonalDetails;
  setPersonalDetails: (next: PersonalDetails | ((prev: PersonalDetails) => PersonalDetails)) => void;
};

const Context = createContext<ContextValue | null>(null);

export function useProfile(): ContextValue {
  const ctx = useContext(Context);
  if (!ctx) throw new Error('useProfile must be used within ProfileProvider');
  return ctx;
}

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [personalDetails, setPersonalDetailsState] = useState<PersonalDetails>(DEFAULT_DETAILS);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await initializeDatabase();
        const user = await getLoggedInUser();
        if (!cancelled && user) {
          setPersonalDetailsState({
            name: user.name,
            email: user.email,
            phone: user.phone || '',
          });
        }
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setPersonalDetails = useCallback((next: PersonalDetails | ((prev: PersonalDetails) => PersonalDetails)) => {
    setPersonalDetailsState((prev) => (typeof next === 'function' ? next(prev) : next));
  }, []);

  return (
    <Context.Provider value={{ personalDetails, setPersonalDetails }}>
      {children}
    </Context.Provider>
  );
}
