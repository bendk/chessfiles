import type { Move } from "~/lib/chess";

/**
 * Where to send the user after an OAuth login completes
 */
export interface LoginReturn {
  bookPath: string;
  game?: GameLocation;
}

/**
 * Location inside a game from a book
 */
export interface GameLocation {
  index: number;
  moves: readonly Move[];
}

const STORAGE_KEY = "login-return";

export function setLoginReturn(loginReturn: LoginReturn) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(loginReturn));
}

/**
 * Get the stored login return value and clear it
 */
export function takeLoginReturn(): LoginReturn | undefined {
  const serialized = localStorage.getItem(STORAGE_KEY);
  localStorage.removeItem(STORAGE_KEY);
  if (serialized === null) {
    return undefined;
  }
  return JSON.parse(serialized) as LoginReturn;
}
