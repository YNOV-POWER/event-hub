"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, type LoginDto, type LoginResult, type UserRole } from "@/api/client";
import { configureHttpClient } from "@/api/http";

export interface AuthUser {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: UserRole;
}

interface AuthSession {
  readonly token: string;
  readonly user: AuthUser;
}

interface AuthContextValue {
  readonly user: AuthUser | null;
  readonly isAuthenticated: boolean;
  readonly sessionExpired: boolean;
  readonly signIn: (credentials: LoginDto) => Promise<AuthUser>;
  readonly updateSession: (result: LoginResult, fallbackEmail?: string) => void;
  readonly signOut: () => void;
  readonly clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toAuthUser(result: LoginResult, fallbackEmail: string = ""): AuthUser {
  return {
    id: result.user.id,
    displayName: result.user.displayName,
    email: result.user.email ?? fallbackEmail,
    role: result.user.role,
  };
}

/**
 * État client partagé (non serveur) : session utilisateur courante en mémoire React (ADR 0002).
 * Les données métier (événements, inscriptions) vivent uniquement dans TanStack Query.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const sessionRef = useRef<AuthSession | null>(null);

  const updateSession = useCallback((result: LoginResult, fallbackEmail?: string) => {
    const email = fallbackEmail ?? sessionRef.current?.user.email ?? "";
    const nextSession: AuthSession = {
      token: result.accessToken,
      user: toAuthUser(result, email),
    };
    sessionRef.current = nextSession;
    setSession(nextSession);
    setSessionExpired(false);
  }, []);

  const signIn = useCallback(
    async (credentials: LoginDto): Promise<AuthUser> => {
      const normalizedEmail = credentials.email.trim().toLowerCase();
      const response = await api.login({
        email: normalizedEmail,
        password: credentials.password,
      });
      const nextSession: AuthSession = {
        token: response.data.accessToken,
        user: toAuthUser(response.data, normalizedEmail),
      };
      sessionRef.current = nextSession;
      setSession(nextSession);
      setSessionExpired(false);
      return nextSession.user;
    },
    [],
  );

  const signOut = useCallback(() => {
    sessionRef.current = null;
    setSession(null);
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  useEffect(() => {
    configureHttpClient({
      getToken: () => sessionRef.current?.token ?? null,
      onUnauthorized: () => {
        // Un 401 sans session active (ex. INVALID_CREDENTIALS au login) n'est pas une expiration
        if (!sessionRef.current) return;
        sessionRef.current = null;
        setSession(null);
        setSessionExpired(true);
      },
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      isAuthenticated: session !== null,
      sessionExpired,
      signIn,
      updateSession,
      signOut,
      clearSessionExpired,
    }),
    [session, sessionExpired, signIn, updateSession, signOut, clearSessionExpired],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
