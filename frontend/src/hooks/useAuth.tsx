"use client";
import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { api, ApiResponseError, reloadToLogin } from "@/lib/api";

interface User {
  id: string;
  email: string;
  role: "SUPER_ADMIN" | "ADMIN" | "TEACHER" | "ACCOUNTANT" | "PARENT";
  schoolId?: string | null;
  emailVerified?: boolean;
  needsManualPasswordSetup?: boolean;
  teacher?: { id: string; name: string } | null;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<User>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

async function fetchCurrentUser() {
  try {
    return await api.get<User>("/auth/me");
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // No token to check — the HttpOnly cookie is invisible to JS.
    // Just call /auth/me; if the cookie is valid the server responds with
    // the user, otherwise it returns 401 and we stay logged out.
    let ignore = false;
    fetchCurrentUser().then((currentUser) => {
      if (ignore) return;
      setUser(currentUser);
      setLoading(false);
    });
    return () => { ignore = true; };
  }, []);

  const login = async (email: string, password: string) => {
    // Server sets the HttpOnly cookie via Set-Cookie header.
    // We ignore the token in the response body (it's there for mobile apps).
    await api.post<{ token: string; user: User }>("/auth/login", { email, password });
    // Keep the same server-side cookie/profile verification before entering
    // any protected workspace. A failed check must not report a successful login.
    const currentUser = await fetchCurrentUser();
    setUser(currentUser);
    if (!currentUser) throw new Error("Sign-in could not be verified. Please try again.");
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout", {});
    } catch {
      // Server logout failed — continue with local cleanup
    }
    setUser(null);
    reloadToLogin();
  };

  const refreshProfile = useCallback(async () => {
    try {
      const current = await api.get<User>("/auth/me");
      setUser(previous => previous?.id === current.id ? current : previous);
      return current;
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 401) setUser(null);
      throw error;
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
