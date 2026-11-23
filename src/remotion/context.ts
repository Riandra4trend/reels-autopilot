import { createContext, useContext } from "react";
import type { BrandStyle } from "../shared/script-schema";
import { resolveTheme, type Theme } from "./theme";

export type ReelContextValue = {
  theme: Theme;
  locale: string;
  /** true bila locale berawalan "en" → label bawaan berbahasa Inggris. */
  english: boolean;
  handle: string;
  brand: BrandStyle | null;
};

export const ReelContext = createContext<ReelContextValue>({
  theme: resolveTheme("midnight", null),
  locale: "id-ID",
  english: false,
  handle: "",
  brand: null,
});

export const useReel = () => useContext(ReelContext);

/** Locale yang valid untuk Intl; locale rusak jatuh ke id-ID agar render tidak crash. */
export const safeLocale = (locale: string): string => {
  try {
    return Intl.NumberFormat.supportedLocalesOf([locale]).length > 0 ? locale : "id-ID";
  } catch {
    return "id-ID";
  }
};
