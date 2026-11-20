"use client";

import { useEffect, useState } from "react";
import { supabase } from "./supabase";

// Mode stok bahan (supabase/31-mode-stok-bahan.sql): true = otomatis dipotong dari resep (bawaan),
// false = manual (resep hanya untuk HPP). Bawaan true bila SQL 31 belum dijalankan.
export const NEED_STOCKMODE_SQL = "Mode stok belum aktif. Jalankan supabase/31-mode-stok-bahan.sql di Supabase (SQL Editor), lalu coba lagi.";

export async function fetchAutoDeduct(): Promise<boolean> {
  const res = await supabase.from("stock_settings").select("auto_deduct").eq("id", true).maybeSingle();
  if (res.error || !res.data) return true;
  return (res.data as unknown as { auto_deduct: boolean }).auto_deduct !== false;
}

export async function saveAutoDeduct(v: boolean): Promise<string | null> {
  const res = await supabase.from("stock_settings").upsert({ id: true, auto_deduct: v, updated_at: new Date().toISOString() });
  if (!res.error) return null;
  return /stock_settings|schema cache/i.test(res.error.message) ? NEED_STOCKMODE_SQL : res.error.message;
}

// null selama memuat
export function useAutoDeduct(): boolean | null {
  const [v, setV] = useState<boolean | null>(null);
  useEffect(() => { fetchAutoDeduct().then(setV); }, []);
  return v;
}
