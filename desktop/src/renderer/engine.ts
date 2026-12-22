import type { Ph } from "./ph";
const ph = (window as any).ph as Ph;

interface Opt { s: string; height: number; fps: number; bitrate: number; audio: boolean }
interface Session { pc: RTCPeerConnection; stream: MediaStream; bitrate: number; ice: RTCIceCandidateInit[]; ready: boolean }
const sessions = new Map<string, Session>();

function stop(s: string) {
  const x = sessions.get(s);
  if (!x) return;
  sessions.delete(s);
  x.stream.getTracks().forEach((t) => t.stop());
  x.pc.close();
}

(window as any).phStart = async (o: Opt) => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: o.fps, max: o.fps }, height: { max: o.height }, cursor: "always" } as any,
    audio: o.audio ? ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false } as any) : false,
  });
  // Tailscale dan LAN memberi alamat langsung; STUN hanya membantu bila perlu.
  const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }], bundlePolicy: "max-bundle" });
  sessions.set(o.s, { pc, stream, bitrate: o.bitrate, ice: [], ready: false });

  const send = (n: string, p: object) => ph.send("rtc-out", { s: o.s, n, p });
  pc.onicecandidate = (e) => { if (e.candidate) send("rtc.ice", { candidate: e.candidate.toJSON() }); };
  let grace: ReturnType<typeof setTimeout> | undefined;
  const end = () => { if (sessions.has(o.s)) { stop(o.s); ph.send("session-end", { s: o.s }); } };
  pc.onconnectionstatechange = () => {
    clearTimeout(grace);
    if (pc.connectionState === "failed") end();
    if (pc.connectionState === "disconnected") grace = setTimeout(end, 15_000);
  };

  const input = pc.createDataChannel("input", { ordered: true });
  input.onmessage = (e) => {
    if (typeof e.data !== "string" || e.data.length > 100_000) return;
    try { ph.send("input", { s: o.s, m: JSON.parse(e.data) }); } catch { /* abaikan pesan rusak */ }
  };

  const [video] = stream.getVideoTracks();
  video.contentHint = "motion";
  video.onended = end;
  const vt = pc.addTransceiver(video, { direction: "sendonly", streams: [stream], sendEncodings: [{ maxBitrate: o.bitrate, maxFramerate: o.fps, priority: "high", networkPriority: "high" }] });
  const caps = RTCRtpSender.getCapabilities("video")!.codecs;
  const rank = (c: { mimeType: string; sdpFmtpLine?: string }) =>
    c.mimeType === "video/H264" ? (c.sdpFmtpLine?.includes("packetization-mode=1") ? 0 : 1) : c.mimeType === "video/VP8" ? 2 : 3;
  vt.setCodecPreferences([...caps].sort((a, b) => rank(a) - rank(b)));
  for (const a of stream.getAudioTracks()) pc.addTrack(a, stream);
  const params = vt.sender.getParameters();
  (params as any).degradationPreference = "maintain-resolution";
  await vt.sender.setParameters(params);

  await pc.setLocalDescription();
  send("rtc.offer", { sdp: pc.localDescription!.sdp });
  return true;
};

/** Mulai dari laju tinggi, supaya gambar langsung tajam dan tidak merangkak naik. */
const boost = (sdp: string, bps: number) =>
  sdp.replace(/(a=fmtp:\d+ (?=[^\r\n]*(?:packetization-mode|profile-level-id))[^\r\n]*)/g, `$1;x-google-start-bitrate=${Math.round(bps / 2500)}`);

ph.on("rtc", async ({ s, n, p }) => {
  const x = sessions.get(s);
  if (!x) return;
  if (n === "rtc.answer") {
    await x.pc.setRemoteDescription({ type: "answer", sdp: boost(p.sdp, x.bitrate) });
    x.ready = true;
    for (const c of x.ice.splice(0)) await x.pc.addIceCandidate(c).catch(() => {});
  } else if (n === "rtc.ice" && p.candidate) {
    if (x.ready) await x.pc.addIceCandidate(p.candidate).catch(() => {});
    else x.ice.push(p.candidate);
  }
});
ph.on("stop", ({ s }) => stop(s));
