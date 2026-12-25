import {
  ClipboardCopy, ClipboardPaste, FolderOpen, Laptop, Lock, MonitorPlay, Moon, Plus, Power, RefreshCw, SendHorizontal, Smartphone, Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Os, Perms } from "../shared/protocol";
import type { Quality, UiPeer, UiState } from "../shared/ui";
import "./app.css";
import { call, ph } from "./ph";

const OS_NAME: Record<Os, string> = { windows: "Windows", linux: "Linux", macos: "macOS", android: "Android" };
interface AppInfo { id: string; name: string; ai?: boolean }
type Say = (m: string) => void;

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "baru saja" : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
};
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);

function App() {
  const [st, setSt] = useState<UiState | null>(null);
  const [sel, setSel] = useState<string>("self");
  const [toast, setToast] = useState("");
  const say = useCallback<Say>((m) => setToast(m), []);
  useEffect(() => {
    void call<UiState>("state").then(setSt);
    return ph.on("state", setSt);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Setelah pairing berhasil, langsung pindah ke perangkat baru.
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!st) return;
    const ids = new Set(st.peers.map((p) => p.id));
    if (known.current && sel === "add") {
      const fresh = st.peers.find((p) => !known.current!.has(p.id)) ?? (st.pairing ? undefined : st.peers.toSorted((a, b) => b.lastSeen - a.lastSeen).find((p) => p.online && Date.now() - p.lastSeen < 3000));
      if (fresh) setSel(fresh.id);
    }
    known.current = ids;
  }, [st, sel]);

  if (!st) return null;
  const peer = st.peers.find((p) => p.id === sel);
  const go = (id: string) => {
    if (id === "add") void call("pair.open");
    else if (sel === "add") void call("pair.close");
    setSel(id);
  };
  return (
    <div className="app">
      <div className="bar" />
      <nav className="rail" aria-label="Perangkat">
        <ul className="line">
          <li className="self on"><Stop name={st.self.name} note={st.standby ? "PC ini, siaga" : `PC ini, ${OS_NAME[st.self.os]}`} current={sel === "self"} onClick={() => go("self")} /></li>
          {st.peers.map((p) => (
            <li key={p.id} className={p.online ? "on" : ""}>
              <Stop name={p.name} note={p.watching ? "Sedang melihat layar ini" : p.online ? `${OS_NAME[p.os]}, tersambung` : `Terakhir ${ago(p.lastSeen)}`} current={sel === p.id} onClick={() => go(p.id)} />
            </li>
          ))}
        </ul>
        <button className="add" onClick={() => go("add")}><Plus size={18} />Tambah perangkat</button>
      </nav>
      <main className="pane" key={sel}>
        {st.self.error && <div className="note err" role="alert">{st.self.error}</div>}
        {sel === "add" ? <Pair st={st} say={say} /> : peer ? <Device p={peer} st={st} say={say} onGone={() => go("self")} /> : <Self st={st} say={say} onAdd={() => go("add")} />}
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

const Stop = (p: { name: string; note: string; current: boolean; onClick: () => void }) => (
  <button className="stop" aria-current={p.current} onClick={p.onClick}><i className="dot" /><span><b>{p.name}</b><small>{p.note}</small></span></button>
);
const Switch = ({ on, set, label, off }: { on: boolean; set: (v: boolean) => void; label: string; off?: boolean }) => (
  <button className="sw" role="switch" aria-checked={on} aria-label={label} disabled={off} onClick={() => set(!on)} />
);

function Self({ st, say, onAdd }: { st: UiState; say: Say; onAdd: () => void }) {
  const [name, setName] = useState(st.self.name);
  const set = (k: string, v: boolean) => call("set", k, v).catch((e) => say(e.message));
  return (
    <>
      <input className="name" aria-label="Nama PC ini" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => call("self.rename", name)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <div className="sub"><span>{OS_NAME[st.self.os]}</span><span>{st.self.addresses[0] ?? "Tidak ada jaringan"}</span></div>
      {!st.peers.length && <div className="note"><span>Belum ada perangkat di stasiun ini.</span><button className="btn" onClick={onAdd}>Tambah perangkat</button></div>}
      <section>
        <h2>Siaga</h2>
        <p style={{ marginBottom: 16, maxWidth: "56ch" }}>Layar jadi gelap seperti tidur, tetapi PC tetap bekerja dan bisa dikontrol dari perangkat lain. Pakai ini sebagai ganti tombol Sleep.</p>
        <button className="btn main" onClick={() => call("standby", !st.standby)}><Moon size={18} />{st.standby ? "Akhiri Siaga" : "Mulai Siaga"}</button>
      </section>
      {st.wake.supported && <WakeSetup st={st} say={say} />}
      <section>
        <h2>Pengaturan</h2>
        <div className="set">
          <div><div>Jangan tidur sendiri<p>PC tidak masuk Sleep karena lama tidak disentuh.</p></div><Switch label="Jangan tidur sendiri" on={st.settings.keepAwake} set={(v) => set("keepAwake", v)} /></div>
          {st.lid.supported && <div><div>Tetap menyala saat layar laptop ditutup<p>Mengubah pengaturan daya Windows. Dikembalikan saat dimatikan. Jangan masukkan laptop ke tas dalam keadaan ini, karena bisa panas.</p></div><Switch label="Tetap menyala saat layar laptop ditutup" on={st.lid.staysOn} set={(v) => call("lid", v).catch((e) => say(e.message))} /></div>}
          <div><div>Buka saat komputer dinyalakan<p>Berjalan di tray tanpa membuka jendela.</p></div><Switch label="Buka saat komputer dinyalakan" on={st.settings.autostart} set={(v) => set("autostart", v)} /></div>
          <div><div>Kirim clipboard otomatis<p>Semua yang kamu salin, termasuk kata sandi, dikirim ke perangkat yang tersambung.</p></div><Switch label="Kirim clipboard otomatis" on={st.settings.clipboardSync} set={(v) => set("clipboardSync", v)} /></div>
          <div><div>Folder file masuk<p>{st.settings.downloadDir}</p></div><div className="row" style={{ flexWrap: "nowrap" }}><button className="btn" onClick={() => call("folder.pick")}>Ganti</button><button className="btn" aria-label="Buka folder" onClick={() => call("folder.open")}><FolderOpen size={18} /></button></div></div>
        </div>
      </section>
    </>
  );
}

function WakeSetup({ st, say }: { st: UiState; say: Say }) {
  const [busy, setBusy] = useState(false);
  const set = async (what: "wake.network" | "wake.direct", v: boolean) => {
    setBusy(true);
    try { await call(what, v); } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section>
      <h2>Bangun dari Sleep</h2>
      <p style={{ marginBottom: 16, maxWidth: "56ch" }}>PC boleh benar-benar tidur. Saat layarnya dibuka dari HP, HP membangunkannya dulu lewat jaringan yang sama. Windows meminta izin administrator untuk tiap pilihan.</p>
      <div className="set">
        <div><div>Bisa dibangunkan dari perangkat lain<p>Selama dicolok, PC juga tidak pindah ke hibernasi. Saat memakai baterai, waktu hibernasinya tidak diubah.</p></div><Switch label="Bisa dibangunkan dari perangkat lain" on={st.wake.network} set={(v) => !busy && void set("wake.network", v)} /></div>
        <div><div>Tanpa PIN setelah bangun<p>Layar kunci tidak bisa dibuka dari HP. Kalau ini menyala, siapa pun yang membangunkan PC ini langsung masuk ke desktopmu.</p></div><Switch label="Tanpa PIN setelah bangun" on={st.wake.direct} set={(v) => !busy && void set("wake.direct", v)} /></div>
      </div>
    </section>
  );
}

function Pair({ st, say }: { st: UiState; say: Say }) {
  const [found, setFound] = useState<{ id: string; name: string; os: Os; host: string; port: number }[] | null>(null);
  const [host, setHost] = useState("");
  const [port, setPort] = useState(47801);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const scan = () => { setFound(null); void call("discover").then(setFound, () => setFound([])); };
  useEffect(scan, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = st.pairing ? Math.max(0, Math.round((st.pairing.expires - now) / 1000)) : 0;
  const submit = async () => {
    setBusy(true);
    try { await call("pair.with", host.trim(), port, code); } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  };
  const others = found?.filter((f) => !st.peers.some((p) => p.id === f.id && p.online)) ?? [];
  return (
    <>
      <h1>Tambah perangkat</h1>
      <div className="pair">
        <div className="qr" style={left ? undefined : { opacity: 0.15 }} dangerouslySetInnerHTML={{ __html: st.pairing?.qr ?? "" }} />
        <div>
          <p>Buka Penghubung di HP, lalu pindai kode ini. Bisa juga ketik alamat dan kodenya.</p>
          <p className="code" style={{ marginTop: 16 }}>{left ? st.pairing!.code.replace(/(.{4})/, "$1 ") : "Kedaluwarsa"}</p>
          <div className="sub" style={{ marginTop: 0 }}><span>{st.self.addresses[0] ?? "Tidak ada jaringan"}{st.self.port !== 47801 && `:${st.self.port}`}</span>{left > 0 && <span>Berlaku {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>}</div>
          <button className="txt" onClick={() => call("pair.open")}><RefreshCw size={16} />Buat kode baru</button>
        </div>
      </div>
      <section>
        <h2>Hubungkan ke komputer lain</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          {others.map((f) => <button key={f.id} className="btn" aria-pressed={host === f.host} onClick={() => { setHost(f.host); setPort(f.port); }}><Laptop size={18} />{f.name}</button>)}
          <button className="txt" onClick={scan} disabled={!found}><RefreshCw size={16} />{found ? (others.length ? "Cari lagi" : "Tidak ada yang ditemukan. Cari lagi") : "Mencari di jaringan…"}</button>
        </div>
        <form className="row" style={{ flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <input className="in" placeholder="Alamat, misalnya 192.168.1.10" aria-label="Alamat" value={host} onChange={(e) => { setHost(e.target.value); setPort(47801); }} />
          <input className="in" style={{ maxWidth: 160 }} placeholder="Kode" aria-label="Kode" value={code} maxLength={9} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="btn" disabled={busy || !host.trim() || code.replace(/\s/g, "").length !== 8}>{busy ? "Menghubungkan…" : "Hubungkan"}</button>
        </form>
      </section>
    </>
  );
}

function Device({ p, st, say, onGone }: { p: UiPeer; st: UiState; say: Say; onGone: () => void }) {
  const phone = p.os === "android";
  const [q, setQ] = useState<Quality>("seimbang");
  const [stat, setStat] = useState<{ cpu?: number; ram?: number; battery?: { percent: number; charging: boolean } | null; standby?: boolean; locked?: boolean; wake?: boolean } | null>(null);
  const [waking, setWaking] = useState(false);
  const [drag, setDrag] = useState(false);
  const [sure, setSure] = useState(false);
  const req = useCallback(<T,>(m: string, b: object = {}) => call<T>("peer.request", p.id, m, b), [p.id]);
  const act = (f: Promise<unknown>, ok?: string) => f.then(() => ok && say(ok), (e) => say(e.message));
  useEffect(() => {
    if (!p.online) return setStat(null);
    const load = () => req<any>("stats.get").then(setStat, () => {});
    void load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [p.online, req]);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const paths = [...e.dataTransfer.files].map((f) => ph.pathOf(f)).filter(Boolean);
    if (p.online && paths.length) act(call("file.send", p.id, paths));
  };
  const mine = st.transfers.filter((t) => t.peer === p.id);
  const perms: [keyof Perms, string, string][] = [
    ["view", "Melihat layar PC ini", ""],
    ["control", "Mengontrol PC ini", "Mouse, keyboard, membuka aplikasi, dan mengirim prompt."],
    ["files", "Mengirim file ke PC ini", ""],
    ["clipboard", "Membaca dan mengisi clipboard", ""],
  ];
  return (
    <div onDragOver={(e) => { e.preventDefault(); if (p.online) setDrag(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)} onDrop={drop}>
      <h1>{p.name}</h1>
      <div className="sub">
        <span>{OS_NAME[p.os]}</span><span>{p.online ? p.address : `Terakhir tersambung ${ago(p.lastSeen)}`}</span>
        {stat?.cpu !== undefined && <span>CPU {stat.cpu}%</span>}{stat?.ram !== undefined && <span>RAM {stat.ram}%</span>}
        {stat?.battery && <span>Baterai {stat.battery.percent}%{stat.battery.charging && ", mengisi"}</span>}{stat?.locked && <span>Terkunci</span>}
      </div>
      {p.watching && <div className="note watch"><span>{p.name} sedang melihat layar ini.</span><button className="btn" onClick={() => call("peer.stopWatching", p.id)}>Hentikan</button></div>}
      <section className="row">
        {p.online ? <>
          <button className="btn main" onClick={() => act(call("screen.open", p.id, { quality: q }))}>{phone ? <Smartphone size={18} /> : <MonitorPlay size={18} />}{p.viewing ? "Tampilkan layar" : "Buka layar"}</button>
          <select aria-label="Kualitas gambar" value={q} onChange={(e) => setQ(e.target.value as Quality)}><option value="hemat">Hemat, 720p</option><option value="seimbang">Seimbang, 1080p</option><option value="tajam">Tajam, resolusi asli</option></select>
        </> : p.canWake ? <button className="btn main" disabled={waking} onClick={() => { setWaking(true); void act(call("peer.wake", p.id), `${p.name} sudah bangun`).finally(() => setWaking(false)); }}><Power size={18} />{waking ? "Membangunkan…" : "Bangunkan"}</button>
          : <p style={{ color: "var(--redup)" }}>Buka Penghubung di {p.name} untuk menyambungkannya lagi.</p>}
      </section>
      {p.online && <>
        <section className="row">
          <button className="btn" onClick={() => act(call("file.pick", p.id))}><Upload size={18} />Kirim file</button>
          <button className="btn" onClick={() => act(call("clip.send", p.id), "Clipboard dikirim")}><ClipboardCopy size={18} />Kirim clipboard</button>
          <button className="btn" onClick={() => act(call("clip.take", p.id), "Clipboard diambil")}><ClipboardPaste size={18} />Ambil clipboard</button>
          {!phone && <>
            <button className="btn" onClick={() => act(req("power", { a: stat?.standby ? "standby.off" : "standby.on" }), stat?.standby ? "Siaga diakhiri" : "Siaga dimulai")}><Moon size={18} />{stat?.standby ? "Akhiri Siaga" : "Mulai Siaga"}</button>
            <button className="btn" onClick={() => act(req("power", { a: "lock" }), "Layar dikunci")}><Lock size={18} />Kunci</button>
            {stat?.wake !== false && <button className="btn" onClick={() => act(req("power", { a: "sleep" }), `${p.name} ditidurkan`)}><Power size={18} />Tidurkan</button>}
          </>}
        </section>
        {mine.length > 0 && <section><h2>File</h2>{mine.slice(0, 5).map((t) => (
          <div className="tr" key={t.id}><div><span>{t.name}</span><small>{t.state === "error" ? t.error : t.state === "done" ? `${t.dir === "in" ? "Diterima" : "Terkirim"}, ${size(t.size)}` : `${size(t.done)} dari ${size(t.size)}`}</small></div>
            {t.state === "active" && <div className="prog"><i style={{ width: `${(100 * t.done) / Math.max(1, t.size)}%` }} /></div>}</div>))}</section>}
        <Launcher key={p.id} phone={phone} req={req} say={say} />
      </>}
      <section>
        <h2>Yang boleh dilakukan {p.name}</h2>
        <div className="set">{perms.map(([k, label, note]) => <div key={k}><div>{label}{note && <p>{note}</p>}</div><Switch label={label} on={p.perms[k]} set={(v) => call("peer.perms", p.id, { [k]: v })} /></div>)}</div>
        <div className="row" style={{ marginTop: 16 }}>
          {sure ? <><span>Hapus {p.name} dari stasiun?</span><button className="btn" onClick={() => { void call("peer.forget", p.id); onGone(); }}>Hapus</button><button className="txt" onClick={() => setSure(false)}>Batal</button></>
            : <button className="txt bad" onClick={() => setSure(true)}>Hapus perangkat</button>}
        </div>
      </section>
      {drag && <div className="drop">Lepaskan untuk mengirim ke {p.name}</div>}
    </div>
  );
}

function Launcher({ phone, req, say }: { phone: boolean; req: <T>(m: string, p?: object) => Promise<T>; say: Say }) {
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [find, setFind] = useState("");
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { req<AppInfo[]>("apps.list").then(setApps, (e) => { setApps([]); say(e.message); }); }, [req, say]);
  const ai = useMemo(() => apps?.filter((a) => a.ai) ?? [], [apps]);
  const shown = useMemo(() => (apps ?? []).filter((a) => a.name.toLowerCase().includes(find.toLowerCase())).slice(0, find ? 48 : 18), [apps, find]);
  const send = async () => {
    setBusy(true);
    try { await req("prompt.send", { app: to || undefined, text, enter: true }); setText(""); say("Prompt terkirim"); } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      {!phone && <section>
        <h2>Tulis prompt</h2>
        <div className="compose">
          <textarea aria-label="Prompt" placeholder="Tulis di sini. Teks ditempel ke aplikasi tujuan, lalu dikirim." value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey && text.trim() && !busy) void send(); }} />
          <footer>
            <div className="pick" role="group" aria-label="Aplikasi tujuan"><button aria-pressed={!to} onClick={() => setTo("")}>Jendela aktif</button>{ai.map((a) => <button key={a.id} aria-pressed={to === a.id} onClick={() => setTo(a.id)}>{a.name}</button>)}</div>
            <button className="btn main" disabled={busy || !text.trim()} onClick={send}><SendHorizontal size={18} />{busy ? "Mengirim…" : "Kirim"}</button>
          </footer>
        </div>
      </section>}
      <section>
        <h2>Aplikasi</h2>
        <input className="in" placeholder="Cari aplikasi" aria-label="Cari aplikasi" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="apps">{shown.map((a) => <button key={a.id} title={a.name} onClick={() => req("apps.launch", { id: a.id }).then(() => say(`${a.name} dibuka`), (e) => say(e.message))}><Icon a={a} req={req} /><span>{a.name}</span></button>)}</div>
        {apps && !shown.length && <p style={{ color: "var(--redup)", marginTop: 16 }}>Tidak ada aplikasi yang cocok.</p>}
      </section>
    </>
  );
}

function Icon({ a, req }: { a: AppInfo; req: <T>(m: string, p?: object) => Promise<T> }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    req<string | null>("apps.icon", { id: a.id }).then((b) => live && b && setSrc(`data:image/png;base64,${b}`), () => {});
    return () => { live = false; };
  }, [a.id, req]);
  return src ? <img className="ico" src={src} alt="" /> : <i className="ico no" style={{ fontStyle: "normal" }}>{a.name[0]}</i>;
}

createRoot(document.getElementById("root")!).render(<App />);
