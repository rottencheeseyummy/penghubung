import type { Os, Perms } from "./protocol";
export interface UiPeer {
  id: string; name: string; os: Os; online: boolean; address: string; perms: Perms; lastSeen: number;
  canWake: boolean; watching: boolean; viewing: boolean;
}
export interface UiTransfer { id: string; peer: string; name: string; size: number; done: number; dir: "in" | "out"; state: "active" | "done" | "error"; error?: string }
export interface Settings { autostart: boolean; keepAwake: boolean; clipboardSync: boolean; downloadDir: string; lidSaved: { ac: number; dc: number } | null; wakeSaved?: { armed: string[]; hibernate: { ac: number; dc: number } | null } | null }
export interface UiState {
  self: { id: string; name: string; os: Os; port: number; addresses: string[]; error: string };
  peers: UiPeer[];
  pairing: { code: string; expires: number; qr: string } | null;
  standby: boolean;
  lid: { supported: boolean; staysOn: boolean };
  wake: { supported: boolean; network: boolean; direct: boolean };
  settings: Settings;
  transfers: UiTransfer[];
}
export type Quality = "hemat" | "seimbang" | "tajam";
export const QUALITY: Record<Quality, { height: number; fps: number; bitrate: number }> = {
  hemat: { height: 720, fps: 30, bitrate: 2_500_000 },
  seimbang: { height: 1080, fps: 60, bitrate: 9_000_000 },
  tajam: { height: 2160, fps: 60, bitrate: 24_000_000 },
};
