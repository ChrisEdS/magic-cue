"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  createTranslate,
  detectLang,
  isLang,
  LANG_COOKIE,
  LANG_STORAGE_KEY,
  LANG_STORAGE_KEY_LEGACY,
  localeFor,
  type Lang,
  type Translate,
} from "./core";
import { LANG_EVENT, readLocal, writeLocal } from "@/lib/storage-keys";

let sessionLang: Lang | null = null;

function readLang(): Lang {
  if (sessionLang) return sessionLang;
  try {
    const stored = readLocal(LANG_STORAGE_KEY, LANG_STORAGE_KEY_LEGACY);
    if (isLang(stored)) return stored;
  } catch {
    // storage blocked: fall through to the browser language
  }
  return detectLang(navigator.language);
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === LANG_STORAGE_KEY ||
      event.key === LANG_STORAGE_KEY_LEGACY
    ) {
      sessionLang = null;
    }
    onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(LANG_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(LANG_EVENT, onChange);
  };
}

type I18nValue = {
  lang: Lang;
  t: Translate;
  locale: string;
  setLang: (lang: Lang) => void;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const lang = useSyncExternalStore<Lang>(subscribe, readLang, () => "de");

  const setLang = useCallback((next: Lang) => {
    sessionLang = next;
    try {
      writeLocal(LANG_STORAGE_KEY, next);
    } catch {
      // not persisted, still applied for this session
    }
    window.dispatchEvent(new Event(LANG_EVENT));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
  }, [lang]);

  const value = useMemo<I18nValue>(
    () => ({ lang, t: createTranslate(lang), locale: localeFor(lang), setLang }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n needs <I18nProvider>");
  return value;
}
