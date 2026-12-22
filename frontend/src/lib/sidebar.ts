// Collapsed/expanded state of the desktop sidebar. It lives on
// <html data-sidebar="collapsed"> so the CSS (the `rail:` variant in
// globals.css) draws the right width before React hydrates; the choice is
// kept in localStorage and applied before the first paint by the script in
// lib/sidebar-script.ts.

import { useSyncExternalStore } from "react";
import { SIDEBAR_STORAGE_KEY as STORAGE_KEY } from "@/lib/sidebar-script";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isCollapsed = () => document.documentElement.dataset.sidebar === "collapsed";

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, isCollapsed, () => false);
}

export function setSidebarCollapsed(collapsed: boolean) {
  document.documentElement.dataset.sidebar = collapsed ? "collapsed" : "expanded";
  try {
    localStorage.setItem(STORAGE_KEY, collapsed ? "collapsed" : "expanded");
  } catch {
    // private mode / storage full: the choice just isn't remembered
  }
  listeners.forEach((l) => l());
}

/**
 * Text of the sidebar that hides when it collapses: fades out at once,
 * and back in only after the sidebar has (mostly) grown, so nothing is seen
 * squeezed or cut while the width animates.
 */
export const RAIL_FADE = "transition-opacity duration-150 delay-100 rail:opacity-0 rail:delay-0 rail:duration-75";

// Sections (groups) the user closed, remembered in localStorage. The menu
// only renders on the client (after login), so no server snapshot matters.
const GROUPS_KEY = "sidebar-closed-groups";
const groupListeners = new Set<() => void>();

function readClosedGroups(): string {
  try {
    return localStorage.getItem(GROUPS_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

let closedGroupsRaw: string | null = null;
const closedGroupsSnapshot = () => (closedGroupsRaw ??= readClosedGroups());

function subscribeGroups(listener: () => void) {
  groupListeners.add(listener);
  return () => {
    groupListeners.delete(listener);
  };
}

function parseGroups(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function useClosedGroups(): string[] {
  const raw = useSyncExternalStore(subscribeGroups, closedGroupsSnapshot, () => "[]");
  return parseGroups(raw);
}

export function setGroupOpen(group: string, open: boolean) {
  const closed = new Set(parseGroups(closedGroupsSnapshot()));
  if (open === !closed.has(group)) return;
  if (open) closed.delete(group);
  else closed.add(group);
  closedGroupsRaw = JSON.stringify([...closed]);
  try {
    localStorage.setItem(GROUPS_KEY, closedGroupsRaw);
  } catch {
    // not remembered
  }
  groupListeners.forEach((l) => l());
}

export const isGroupClosed = (group: string) => parseGroups(closedGroupsSnapshot()).includes(group);
