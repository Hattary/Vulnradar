import { useCallback, useMemo, useState } from "react";
import { getLocalKeywords, saveLocalKeywords } from "../lib/localStore";
import type { Keyword } from "../types/keyword";

export type { Keyword } from "../types/keyword";

function newId() { return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`; }

export function useKeywordFilter() {
  const [keywords, setKeywords] = useState<Keyword[]>(() => getLocalKeywords());
  const [newKeyword, setNewKeyword] = useState("");
  const updateKeywords = useCallback((next: Keyword[]) => { setKeywords(next); saveLocalKeywords(next); }, []);
  const addKeyword = useCallback(async (text: string) => {
    const value = text.trim();
    if (!value || keywords.some((item) => item.text.toLowerCase() === value.toLowerCase())) return false;
    updateKeywords([...keywords, { id: newId(), text: value, colorClass: "green", isActive: true }]); return true;
  }, [keywords, updateKeywords]);
  const removeKeyword = useCallback(async (id: string) => updateKeywords(keywords.filter((item) => item.id !== id)), [keywords, updateKeywords]);
  const toggleKeyword = useCallback(async (id: string) => updateKeywords(keywords.map((item) => item.id === id ? { ...item, isActive: !item.isActive } : item)), [keywords, updateKeywords]);
  const clearKeywords = useCallback(async () => updateKeywords([]), [updateKeywords]);
  const toggleAllKeywords = useCallback(async () => { const active = !keywords.every((item) => item.isActive); updateKeywords(keywords.map((item) => ({ ...item, isActive: active }))); }, [keywords, updateKeywords]);
  const importKeywords = useCallback((values: string[]) => {
    const known = new Set(keywords.map((item) => item.text.trim().toLocaleLowerCase()));
    const additions: Keyword[] = [];
    for (const raw of values) {
      const text = raw.trim();
      const key = text.toLocaleLowerCase();
      if (!text || known.has(key)) continue;
      known.add(key);
      additions.push({ id: newId(), text, colorClass: "green", isActive: true });
    }
    if (additions.length) updateKeywords([...keywords, ...additions]);
    return additions.length;
  }, [keywords, updateKeywords]);
  const activeKeywords = useMemo(() => keywords.filter((item) => item.isActive), [keywords]);
  return { keywords, activeKeywords, newKeyword, setNewKeyword, addKeyword, removeKeyword, toggleKeyword, clearKeywords, toggleAllKeywords, importKeywords };
}
