"use client";

import { useCallback, useEffect, useState } from "react";
import { buildDailyReport } from "@/lib/dailyreport";
import { todayJkt } from "@/lib/format";
import { Card, Label, btnCls, btnGhostCls, inputCls } from "@/components/ui";

const KEY_TIME = "laporan-wa-jam";
const KEY_SENT = "laporan-wa-terkirim";
const DEFAULT_TIME = "21:20";

const nowJkt = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* abaikan */ } };

// Laporan harian siap kirim ke grup WhatsApp: teks dibuat otomatis, dikirim dengan satu ketukan.
// Jam pengingat bisa diubah (disimpan di perangkat ini). Tanpa HPP dan laba.
export default function DailyReport() {
  const [date, setDate] = useState(todayJkt());
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [time, setTime] = useState(DEFAULT_TIME);
  const [sentOn, setSentOn] = useState<string | null>(null);
  const [now, setNow] = useState("00:00");
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    setTime(read(KEY_TIME) || DEFAULT_TIME);
    setSentOn(read(KEY_SENT));
    setNow(nowJkt());
    const t = setInterval(() => setNow(nowJkt()), 30000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setInfo(null);
    try {
      setText(await buildDailyReport(date));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal membuat laporan");
    }
    setLoading(false);
  }, [date]);
  useEffect(() => { load(); }, [load]);

  const isToday = date === todayJkt();
  const due = isToday && now >= time && sentOn !== todayJkt();

  function changeTime(v: string) {
    setTime(v);
    if (v) write(KEY_TIME, v);
  }

  function markSent() {
    write(KEY_SENT, date);
    if (date === todayJkt()) setSentOn(date);
  }

  function sendWa() {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    markSent();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setInfo("Teks disalin. Tempel di grup WhatsApp.");
    } catch {
      setInfo("Tidak bisa menyalin otomatis. Tekan lama teks di bawah untuk menyalin.");
    }
  }

  return (
    <Card className={`mb-4 space-y-3 ${due ? "border-amber-400 bg-amber-50" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Laporan harian ke WhatsApp</h2>
          <p className="text-xs text-stone-500">Penjualan, platform, terlaris, dan stok menipis. Tanpa HPP dan laba.</p>
        </div>
      </div>

      {due && (
        <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900">
          Waktunya kirim laporan harian (pengingat pukul {time}).
        </p>
      )}
      {isToday && sentOn === todayJkt() && <p className="text-xs text-brand-800">Laporan hari ini sudah dikirim dari perangkat ini.</p>}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>Tanggal laporan</Label>
          <input type="date" className={inputCls} value={date} max={todayJkt()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div>
          <Label>Jam pengingat</Label>
          <input type="time" className={inputCls} value={time} onChange={(e) => changeTime(e.target.value)} />
        </div>
      </div>

      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
      <textarea
        className="h-56 w-full resize-y rounded-xl border border-stone-300 bg-white px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-700/25"
        value={loading ? "Memuat laporan…" : text}
        onChange={(e) => setText(e.target.value)}
        readOnly={loading}
        aria-label="Isi laporan (bisa diedit sebelum dikirim)"
      />
      <p className="text-xs text-stone-500">Teks di atas boleh diedit dulu. Di WhatsApp, pilih grup tujuan lalu kirim.</p>

      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={`${btnCls} w-full`} onClick={sendWa} disabled={loading || !!err || !text}>Kirim ke WhatsApp</button>
        <button type="button" className={`${btnGhostCls} w-full`} onClick={copy} disabled={loading || !text}>Salin teks</button>
      </div>
      <button type="button" className="text-sm font-medium text-brand-800 underline" onClick={load}>Muat ulang data</button>
      {info && <p className="text-xs text-stone-600">{info}</p>}
    </Card>
  );
}
