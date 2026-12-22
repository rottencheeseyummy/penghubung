import { ArrowLeft, Bell, Circle, Maximize, Square, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Os } from "../shared/protocol";
import { ph } from "./ph";
import "./viewer.css";

interface Info { s?: string; name?: string; os?: Os; status?: string; error?: string; control?: boolean }

function Viewer() {
  const [info, setInfo] = useState<Info>({});
  const [live, setLive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [stat, setStat] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const chan = useRef<RTCDataChannel | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const phone = info.os === "android";
  const emit = (m: object) => { if (chan.current?.readyState === "open") chan.current.send(JSON.stringify(m)); };

  useEffect(() => {
    const ice: RTCIceCandidateInit[] = [];
    const offInfo = ph.on("viewer", (d: Info) => setInfo((x) => ({ ...x, ...d })));
    const offRtc = ph.on("rtc", async ({ s, n, p }) => {
      const send = (name: string, body: object) => ph.send("rtc-out", { s, n: name, p: body });
      if (n === "rtc.offer") {
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
        pcRef.current = pc;
        pc.onicecandidate = (e) => e.candidate && send("rtc.ice", { candidate: e.candidate.toJSON() });
        pc.ondatachannel = (e) => (chan.current = e.channel);
        pc.ontrack = (e) => {
          (e.receiver as any).jitterBufferTarget = 0;
          if (video.current && e.track.kind === "video") video.current.srcObject = e.streams[0];
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "connected") setLive(true);
          if (pc.connectionState === "failed") setInfo((x) => ({ ...x, error: "Jalur video tidak bisa dibuat. Periksa firewall atau jaringan." }));
        };
        await pc.setRemoteDescription({ type: "offer", sdp: p.sdp });
        await pc.setLocalDescription();
        send("rtc.answer", { sdp: pc.localDescription!.sdp });
        for (const c of ice.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (n === "rtc.ice" && p.candidate) {
        if (pcRef.current?.remoteDescription) await pcRef.current.addIceCandidate(p.candidate).catch(() => {});
        else ice.push(p.candidate);
      }
    });
    const t = setInterval(async () => {
      const rows = await pcRef.current?.getStats();
      let fps = 0, rtt = 0, h = 0;
      rows?.forEach((r: any) => {
        if (r.type === "inbound-rtp" && r.kind === "video") { fps = r.framesPerSecond ?? 0; h = r.frameHeight ?? 0; }
        if (r.type === "candidate-pair" && r.nominated) rtt = Math.round(1000 * (r.currentRoundTripTime ?? 0));
      });
      if (h) setStat(`${h}p  ${fps} fps  ${rtt} ms`);
    }, 1000);
    return () => { offInfo(); offRtc(); clearInterval(t); pcRef.current?.close(); };
  }, []);

  useEffect(() => {
    const held = new Set<string>();
    const key = (e: KeyboardEvent, d: 0 | 1) => {
      e.preventDefault();
      // HP menerima teks; keyboard fisik di HP tidak mengenal tata letak PC.
      if (phone) {
        if (d && e.key.length === 1 && !e.ctrlKey && !e.metaKey) emit({ k: "t", s: e.key });
        else if (d && e.key === "Escape") emit({ k: "g", a: "back" });
        else if (d) emit({ k: "k", c: e.code, d: 1 });
        return;
      }
      d ? held.add(e.code) : held.delete(e.code);
      emit({ k: "k", c: e.code, d });
    };
    const down = (e: KeyboardEvent) => key(e, 1), up = (e: KeyboardEvent) => key(e, 0);
    const blur = () => { for (const c of held) emit({ k: "k", c, d: 0 }); held.clear(); };
    addEventListener("keydown", down); addEventListener("keyup", up); addEventListener("blur", blur);
    return () => { removeEventListener("keydown", down); removeEventListener("keyup", up); removeEventListener("blur", blur); };
  }, [phone]);

  const point = (e: { clientX: number; clientY: number }) => {
    const v = video.current!, r = v.getBoundingClientRect();
    const k = Math.min(r.width / (v.videoWidth || 1), r.height / (v.videoHeight || 1));
    const w = v.videoWidth * k, h = v.videoHeight * k;
    return { x: (e.clientX - r.left - (r.width - w) / 2) / w, y: (e.clientY - r.top - (r.height - h) / 2) / h };
  };
  const last = useRef(0);
  const move = (e: PointerEvent) => {
    if (phone && !e.buttons) return;
    if (e.timeStamp - last.current < 7) return;
    last.current = e.timeStamp;
    emit({ k: "m", ...point(e) });
  };
  const press = (e: PointerEvent, d: 0 | 1) => {
    if (d) e.currentTarget.setPointerCapture(e.pointerId);
    if (phone && e.button === 2) { if (d) emit({ k: "g", a: "back" }); return; }
    const p = point(e);
    if (d && (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return;
    emit({ k: "m", ...p });
    emit({ k: "b", b: e.button, d });
  };
  const full = async () => {
    if (document.fullscreenElement) return document.exitFullscreen();
    await document.documentElement.requestFullscreen();
    await (navigator as any).keyboard?.lock?.();
  };
  const nav = (a: string) => emit({ k: "g", a });
  return (
    <>
      <div className={`stage ${phone ? "" : "pc"}`}>
        <video ref={video} autoPlay playsInline muted={muted} onPointerMove={move} onPointerDown={(e) => press(e, 1)} onPointerUp={(e) => press(e, 0)}
          onContextMenu={(e) => e.preventDefault()} onWheel={(e) => emit({ k: "w", x: e.deltaX, y: e.deltaY, ...(phone ? { at: point(e) } : {}) })} />
        {(info.error || !live) && <div className="msg" role="status"><p>{info.error ?? info.status ?? "Menyambungkan…"}</p>{!info.error && <i />}</div>}
      </div>
      {live && !info.error && <div className="tool">
        {phone && <><button aria-label="Kembali" onClick={() => nav("back")}><ArrowLeft size={18} /></button><button aria-label="Beranda" onClick={() => nav("home")}><Circle size={18} /></button><button aria-label="Aplikasi terbaru" onClick={() => nav("recents")}><Square size={18} /></button><button aria-label="Notifikasi" onClick={() => nav("notifications")}><Bell size={18} /></button></>}
        <span>{info.control === false ? "Hanya melihat" : stat}</span>
        {!phone && <button aria-label={muted ? "Nyalakan suara" : "Matikan suara"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>}
        <button aria-label="Layar penuh" onClick={full}><Maximize size={18} /></button>
      </div>}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Viewer />);
