"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchAutoDeduct, saveAutoDeduct } from "@/lib/stockmode";
import { Card, Notice, PageTitle, btnCls, type Msg } from "@/components/ui";
import OwnerOnly from "@/components/OwnerOnly";

export default function StockModePage() {
  const [auto, setAuto] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  useEffect(() => { fetchAutoDeduct().then((v) => { setAuto(v); setSaved(v); }); }, []);

  async function save() {
    if (auto === null) return;
    setBusy(true);
    const err = await saveAutoDeduct(auto);
    setBusy(false);
    if (err) return setMsg({ type: "err", text: err });
    setSaved(auto);
    setMsg({
      type: "ok",
      text: auto
        ? "Stok bahan kembali dipotong otomatis dari resep untuk pencatatan berikutnya."
        : "Mode manual aktif. Resep tidak lagi memotong stok bahan; stok berubah lewat Belanja, Pakai, Waste, dan Opname.",
    });
  }

  const opt = (value: boolean, title: string, lines: string[]) => (
    <button
      type="button"
      onClick={() => setAuto(value)}
      className={`w-full rounded-xl border p-3 text-left ${auto === value ? "border-brand-700 bg-brand-50" : "border-stone-300 bg-white"}`}
    >
      <div className="flex items-center gap-2 font-semibold">
        <span className={`inline-block h-4 w-4 rounded-full border ${auto === value ? "border-brand-700 bg-brand-700" : "border-stone-400"}`} />
        {title}
      </div>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-9 text-sm text-stone-600">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
    </button>
  );

  return (
    <OwnerOnly>
      <PageTitle sub="Atur apakah resep ikut memotong stok bahan. HPP tetap dihitung dari resep di kedua mode.">Mode stok bahan</PageTitle>
      <Notice msg={msg} />
      {auto === null ? (
        <p className="py-6 text-center text-sm text-stone-500">Memuat…</p>
      ) : (
        <div className="space-y-3">
          {opt(false, "Manual (stok aktual)", [
            "Resep tidak memotong stok bahan saat produksi atau penjualan.",
            "Stok bahan hanya berubah lewat Belanja, Pakai, Waste, dan Opname.",
            "Resep dipakai untuk HPP sebagai pembanding.",
          ])}
          {opt(true, "Otomatis dari resep", [
            "Produksi dan penjualan memotong stok bahan sesuai resep (cara sebelumnya).",
            "Perlu resep yang akurat; selisih diperbaiki lewat Opname.",
          ])}
          <Card className="space-y-1 bg-stone-50 text-xs text-stone-600">
            <p>Perubahan hanya berlaku untuk pencatatan berikutnya. Penjualan dan produksi lama tidak diubah.</p>
            <p>Kemasan per transaksi (plastik, kabel ties) dan bahan di Pesanan Khusus tetap memotong stok di kedua mode, karena jumlahnya Anda tentukan sendiri.</p>
            <p>
              Setelah pindah ke Manual, lakukan satu kali <Link href="/stock" className="underline">Opname</Link> untuk menyamakan stok dengan kondisi lapangan.
            </p>
          </Card>
          <button type="button" className={`${btnCls} w-full`} onClick={save} disabled={busy || auto === saved}>
            {busy ? "Menyimpan…" : auto === saved ? "Tersimpan" : "Simpan mode stok"}
          </button>
        </div>
      )}
    </OwnerOnly>
  );
}
