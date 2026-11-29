import React, { useEffect, useMemo, useState } from 'react';
import { Crop, RotateCcw, Check, X } from 'lucide-react';

type CropBox = { x: number; y: number; width: number; height: number };

interface InvoiceCropEditorProps {
  file: File;
  onApply: (croppedFile: File) => void;
  onClose: () => void;
}

export const InvoiceCropEditor: React.FC<InvoiceCropEditorProps> = ({ file, onApply, onClose }) => {
  const [box, setBox] = useState<CropBox>({ x: 2, y: 2, width: 96, height: 96 });
  const [imageUrl, setImageUrl] = useState('');
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const cropAspectRatio = imageSize
    ? (imageSize.width * box.width) / (imageSize.height * box.height)
    : 0.75;

  const previewStyle = useMemo(() => ({
    width: `${10000 / box.width}%`,
    height: `${10000 / box.height}%`,
    left: `-${box.x * 100 / box.width}%`,
    top: `-${box.y * 100 / box.height}%`,
    maxWidth: 'none' as const,
    maxHeight: 'none' as const,
  }), [box]);

  const update = (key: keyof CropBox, value: number) => {
    setBox((current) => {
      const next = { ...current, [key]: value };
      next.width = Math.max(15, Math.min(next.width, 100 - next.x));
      next.height = Math.max(15, Math.min(next.height, 100 - next.y));
      next.x = Math.max(0, Math.min(next.x, 100 - next.width));
      next.y = Math.max(0, Math.min(next.y, 100 - next.height));
      return next;
    });
  };

  const applyCrop = async () => {
    if (!imageUrl || busy) return;
    setBusy(true);
    try {
      const image = new Image();
      image.src = imageUrl;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('تعذر قراءة الصورة للاقتصاص.'));
      });
      const sx = Math.round(image.naturalWidth * box.x / 100);
      const sy = Math.round(image.naturalHeight * box.y / 100);
      const sw = Math.max(1, Math.round(image.naturalWidth * box.width / 100));
      const sh = Math.max(1, Math.round(image.naturalHeight * box.height / 100));
      const canvas = document.createElement('canvas');
      const outputScale = Math.min(1, 5000 / Math.max(sw, sh));
      canvas.width = Math.max(1, Math.round(sw * outputScale));
      canvas.height = Math.max(1, Math.round(sh * outputScale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('المتصفح لا يدعم معالجة الصورة.');
      context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error('فشل إنشاء الصورة المقصوصة.')), 'image/jpeg', 0.94)
      );
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'invoice';
      onApply(new File([blob], `${baseName}-cropped.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'تعذر اقتصاص الصورة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-2 sm:p-5" role="dialog" aria-modal="true" aria-label="اقتصاص الفاتورة">
      <div className="flex max-h-[96dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
          <div className="flex items-center gap-2"><Crop className="h-5 w-5 text-emerald-400"/><div><div className="text-sm font-bold">تحديد حدود الفاتورة</div><div className="text-[11px] text-slate-300">عدّل الإطار ليطابق الورقة قبل إرسالها للتحليل</div></div></div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-white/10" aria-label="إغلاق"><X className="h-5 w-5"/></button>
        </div>
        <div className="grid min-h-0 gap-4 overflow-y-auto p-3 sm:grid-cols-2 sm:p-4">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">الصورة الأصلية — اضبط حدود الورقة من عناصر التحكم</div>
            <div className="relative mx-auto max-h-[48dvh] w-full overflow-hidden rounded-xl bg-slate-900" style={{ aspectRatio: imageSize ? `${imageSize.width} / ${imageSize.height}` : '3 / 4' }}>
              {imageUrl && <img src={imageUrl} alt="الفاتورة الأصلية" onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} className="h-full w-full object-fill"/>}
              <div className="pointer-events-none absolute border-2 border-emerald-400 bg-emerald-400/10 shadow-[0_0_0_999px_rgba(2,6,23,0.48)]" style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.width}%`, height: `${box.height}%` }}/>
            </div>
            <div className="text-[10px] text-slate-500">المعاينة توضح الجزء الذي سيبقى بعد الاقتصاص.</div>
          </div>
          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-700">معاينة الجزء الناتج</div>
            <div className="relative mx-auto max-h-48 max-w-full overflow-hidden rounded-xl border bg-slate-100" style={{ aspectRatio: cropAspectRatio, height: '12rem' }}>
              {imageUrl && <img src={imageUrl} alt="معاينة الاقتصاص" className="absolute" style={previewStyle}/>}
            </div>
            {([
              ['x', 'الإزاحة الأفقية', box.x, 0, 85],
              ['y', 'الإزاحة الرأسية', box.y, 0, 85],
              ['width', 'عرض الجزء', box.width, 15, 100 - box.x],
              ['height', 'ارتفاع الجزء', box.height, 15, 100 - box.y],
            ] as const).map(([key, label, value, min, max]) => (
              <label key={key} className="block text-xs text-slate-700">
                <span className="mb-1 flex justify-between"><span>{label}</span><b>{Math.round(value)}%</b></span>
                <input type="range" min={min} max={max} value={value} onChange={(event) => update(key, Number(event.target.value))} className="w-full accent-emerald-600"/>
              </label>
            ))}
            <button type="button" onClick={() => setBox({ x: 2, y: 2, width: 96, height: 96 })} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600"><RotateCcw className="h-3.5 w-3.5"/>إعادة ضبط الإطار</button>
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 border-t bg-slate-50 p-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="rounded-xl border px-4 py-2.5 text-sm font-semibold text-slate-600">إلغاء</button>
          <button type="button" disabled={busy || !imageUrl} onClick={applyCrop} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Check className="h-4 w-4"/>{busy ? 'جاري الاقتصاص...' : 'اعتماد الاقتصاص'}</button>
        </div>
      </div>
    </div>
  );
};
