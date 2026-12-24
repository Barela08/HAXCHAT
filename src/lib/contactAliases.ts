import { useEffect, useState } from 'react';

const ALIAS_EVENT = 'haxchat:aliases-updated';

function getStorageKey(ownerUid: string): string {
  return `haxchat_contact_aliases_${ownerUid}`;
}

export function getContactAliasesMap(ownerUid: string): Record<string, string> {
  if (!ownerUid || typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getStorageKey(ownerUid));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string' && val.trim()) {
        clean[key] = val.trim().slice(0, 60);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function getContactAlias(ownerUid: string, peerUid: string): string {
  if (!ownerUid || !peerUid) return '';
  return getContactAliasesMap(ownerUid)[peerUid] || '';
}

export function getEffectiveContactName(
  ownerUid: string,
  peerUid: string,
  fallbackName: string,
): string {
  return getContactAlias(ownerUid, peerUid) || fallbackName;
}

export function setContactAlias(ownerUid: string, peerUid: string, customName: string): void {
  if (!ownerUid || !peerUid || typeof localStorage === 'undefined') return;
  const current = getContactAliasesMap(ownerUid);
  const trimmed = customName.trim().slice(0, 60);
  if (trimmed) {
    current[peerUid] = trimmed;
  } else {
    delete current[peerUid];
  }
  try {
    localStorage.setItem(getStorageKey(ownerUid), JSON.stringify(current));
    window.dispatchEvent(new CustomEvent(ALIAS_EVENT, { detail: { ownerUid, peerUid } }));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function removeContactAlias(ownerUid: string, peerUid: string): void {
  setContactAlias(ownerUid, peerUid, '');
}

export function useContactAliases(ownerUid: string): {
  aliases: Record<string, string>;
  resolveName: (peerUid: string, fallbackName: string) => string;
  saveAlias: (peerUid: string, customName: string) => void;
  clearAlias: (peerUid: string) => void;
} {
  const [aliases, setAliases] = useState<Record<string, string>>(() =>
    getContactAliasesMap(ownerUid),
  );

  useEffect(() => {
    setAliases(getContactAliasesMap(ownerUid));
    const onUpdated = () => {
      setAliases(getContactAliasesMap(ownerUid));
    };
    window.addEventListener(ALIAS_EVENT, onUpdated);
    window.addEventListener('storage', onUpdated);
    return () => {
      window.removeEventListener(ALIAS_EVENT, onUpdated);
      window.removeEventListener('storage', onUpdated);
    };
  }, [ownerUid]);

  return {
    aliases,
    resolveName: (peerUid: string, fallbackName: string) => aliases[peerUid] || fallbackName,
    saveAlias: (peerUid: string, customName: string) => setContactAlias(ownerUid, peerUid, customName),
    clearAlias: (peerUid: string) => removeContactAlias(ownerUid, peerUid),
  };
}
