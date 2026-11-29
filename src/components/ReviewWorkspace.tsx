import { authenticatedFetch } from '../auth/supabaseClient';
import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  ChevronLeft,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sparkles,
  Save,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Image as ImageIcon,
  FileSpreadsheet,
  Loader2,
  Maximize2,
  Contrast,
} from 'lucide-react';
import { InvoiceRecord, Operation, DocumentType } from '../types';
import { getInvoiceImage, saveInvoiceImage } from '../services/dbService';
import { generateUuid } from '../services/localStore';
import { downloadOperationExcel } from '../services/excelService';
import { findDuplicateInvoice } from '../services/invoiceDeduplication';
import {
  getOfficialTemplate,
  getSheetSchemaByType,
  TemplateSheetInfo,
} from '../services/templateService';
import { DynamicTemplateFields } from './DynamicTemplateFields';

interface ReviewWorkspaceProps {
  operation: Operation;
  activeInvoiceId: string;
  onUpdateOperation: (op: Operation) => void;
  onBackToDashboard: () => void;
  onSelectInvoice: (id: string) => void;
}

function toOptionalNum(val: any): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

export const ReviewWorkspace: React.FC<ReviewWorkspaceProps> = ({
  operation,
  activeInvoiceId,
  onUpdateOperation,
  onBackToDashboard,
  onSelectInvoice,
}) => {
  const invoices = operation.invoices || [];
  const currentIndex = Math.max(
    0,
    invoices.findIndex((i) => i.id === activeInvoiceId)
  );
  const currentInvoice = invoices[currentIndex] || invoices[0];

  const [zoom, setZoom] = useState(1);
  const [imageRotation, setImageRotation] = useState(0);
  const [highContrast, setHighContrast] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const imageViewerRef = useRef<HTMLDivElement>(null);
  const [imageLightboxOpen, setImageLightboxOpen] = useState(false);
  const [extractingSingle, setExtractingSingle] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);
  const [aiClassifyHint, setAiClassifyHint] = useState<'auto' | 'مبيعات' | 'مشتريات'>('auto');
  const [templateSheets, setTemplateSheets] = useState<TemplateSheetInfo[]>([]);
  const [hydratedImages, setHydratedImages] = useState<Record<string, { base64: string; mimeType: string }>>({});
  const [activeImageObjectUrl, setActiveImageObjectUrl] = useState<string>();
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setZoom(1);
    setImageRotation(0);
    setPan({ x: 0, y: 0 });
    setHighContrast(false);
    setImageLightboxOpen(false);
    if (!currentInvoice) return;
    if (currentInvoice.documentType === 'مبيعات' || currentInvoice.documentType === 'مشتريات') {
      setAiClassifyHint(currentInvoice.documentType);
    } else {
      setAiClassifyHint('auto');
    }
  }, [currentInvoice?.id]);

  useEffect(() => {
    getOfficialTemplate()
      .then((tpl) => setTemplateSheets(tpl.sheets))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (currentInvoice?.selectedPosition) {
      setZoom(1.65);
      setPan({ x: 0, y: 0 });
    }
  }, [currentInvoice?.id, currentInvoice?.selectedPosition]);

  useEffect(() => {
    let cancelled = false;
    async function loadImages() {
      const updates: Record<string, { base64: string; mimeType: string }> = {};
      for (const inv of invoices) {
        if (inv.imageBase64) {
          updates[inv.id] = {
            base64: inv.imageBase64,
            mimeType: inv.imageMimeType || 'image/jpeg',
          };
        } else if (!hydratedImages[inv.id]) {
          const stored = await getInvoiceImage(inv.id, inv.storagePath);
          if (stored && !cancelled) {
            updates[inv.id] = {
              base64: stored.imageBase64,
              mimeType: stored.imageMimeType || 'image/jpeg',
            };
          }
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setHydratedImages((prev) => ({ ...prev, ...updates }));
      }
    }
    loadImages();
    return () => {
      cancelled = true;
    };
  }, [operation.id, invoices.length]);

  useEffect(() => {
    const image = currentInvoice?.imageBase64
      ? { base64: currentInvoice.imageBase64, mimeType: currentInvoice.imageMimeType || 'image/jpeg' }
      : currentInvoice ? hydratedImages[currentInvoice.id] : undefined;
    if (!image?.base64) {
      setActiveImageObjectUrl(undefined);
      return;
    }
    let objectUrl: string | undefined;
    try {
      const binary = atob(image.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: image.mimeType || 'image/jpeg' }));
      setActiveImageObjectUrl(objectUrl);
    } catch {
      setActiveImageObjectUrl(undefined);
    }
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [currentInvoice?.id, currentInvoice?.imageBase64, currentInvoice?.imageMimeType, hydratedImages[currentInvoice?.id || '']?.base64]);

  if (!currentInvoice) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-100 px-4 py-16 text-center">
        <h3 className="text-xl font-bold text-slate-800 mb-2">لا توجد فواتير للمراجعة</h3>
        <p className="text-slate-500 mb-6">يرجى رفع صور أو إضافة فواتير جديدة أولاً.</p>
        <button
          onClick={onBackToDashboard}
          className="px-6 py-3 bg-emerald-600 text-white rounded-2xl font-bold shadow-md hover:bg-emerald-500 transition"
        >
          العودة للوحة التحكم
        </button>
      </div>
    );
  }

  const activeImg = currentInvoice.imageBase64
    ? { base64: currentInvoice.imageBase64, mimeType: currentInvoice.imageMimeType || 'image/jpeg' }
    : hydratedImages[currentInvoice.id];

  const isSales = currentInvoice.documentType === 'مبيعات';
  const isPurchases = currentInvoice.documentType === 'مشتريات';
  const needsType = currentInvoice.documentType === 'يحتاج تحديد النوع';
  const missingDate = !currentInvoice.invoiceDate || !currentInvoice.invoiceDate.trim();
  const missingCashNetworkSplit =
    isSales && currentInvoice.cashSales === undefined && currentInvoice.networkSales === undefined;

  const priorOrCompletedInvoices = invoices.filter(
    (inv, idx) => inv.id !== currentInvoice.id && (inv.status === 'مكتملة' || idx < currentIndex)
  );
  const currentDuplicateMatch = findDuplicateInvoice(currentInvoice, priorOrCompletedInvoices);
  const hasDuplicateWarning =
    currentDuplicateMatch.isDuplicate ||
    Boolean(currentInvoice.classificationReason?.includes('تنبيه تكرار'));

  const activeSheetInfo =
    isSales || isPurchases ? getSheetSchemaByType(templateSheets, isSales ? 'مبيعات' : 'مشتريات') : undefined;

  const updateInvoiceInList = (updatedInv: InvoiceRecord) => {
    const nowIso = new Date().toISOString();
    const normalizedInv: InvoiceRecord = {
      ...updatedInv,
      syncStatus: 'pending',
      updatedAt: nowIso,
      status:
        updatedInv.status === 'مكتملة' &&
        (!updatedInv.invoiceDate?.trim() || updatedInv.documentType === 'يحتاج تحديد النوع')
          ? 'تحتاج مراجعة'
          : updatedInv.status,
    };
    const newInvoices = invoices.map((inv) => (inv.id === normalizedInv.id ? normalizedInv : inv));
    onUpdateOperation({
      ...operation,
      invoices: newInvoices,
      updatedAt: nowIso,
    });
  };

  const handleUpdateCurrentInvoice = (updater: (prev: InvoiceRecord) => InvoiceRecord) => {
    const next = updater(currentInvoice);
    updateInvoiceInList(next);
  };

  const handleFieldChange = (field: keyof InvoiceRecord, value: any) => {
    updateInvoiceInList({
      ...currentInvoice,
      [field]: value,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleCreateOtherInvoiceRecord = () => {
    if (!currentInvoice.selectedPosition || Number(currentInvoice.multiInvoiceCheck?.detected_count || 0) < 2) return;
    const otherPosition: 'top' | 'bottom' = currentInvoice.selectedPosition === 'top' ? 'bottom' : 'top';
    const now = new Date().toISOString();
    const newId = generateUuid();
    const multiInvoiceCheck = {
      ...(currentInvoice.multiInvoiceCheck as NonNullable<InvoiceRecord['multiInvoiceCheck']>),
      requires_user_selection: true,
      selected_position: null,
    };
    const separateRecord: InvoiceRecord = {
      ...currentInvoice,
      id: newId,
      invoiceNumber: '',
      invoiceDate: '',
      documentType: 'يحتاج تحديد النوع',
      issuerName: '',
      clientName: '',
      issuerTaxId: '',
      clientTaxId: '',
      currency: '',
      subtotal: undefined,
      taxAmount: undefined,
      taxRate: undefined,
      discount: undefined,
      grandTotal: undefined,
      cashSales: undefined,
      networkSales: undefined,
      notes: '',
      items: [],
      customFieldsValues: {},
      extraColumnsData: {
        imageSha256: currentInvoice.imageSha256 || currentInvoice.extraColumnsData?.imageSha256,
        multiInvoiceCheck,
      },
      imageBase64: activeImg?.base64,
      storagePath: undefined,
      selectedPosition: undefined,
      multiInvoiceCheck,
      needsHumanReview: true,
      auditNotes: [],
      unclearFields: [],
      status: 'تحتاج مراجعة',
      processingStatus: undefined,
      syncStatus: 'pending',
      createdAt: now.split('T')[0],
      updatedAt: now,
    };
    onUpdateOperation({ ...operation, invoices: [...invoices, separateRecord], updatedAt: now });
    onSelectInvoice(newId);
    setMsg({ type: 'success', text: `تم إنشاء سجل مستقل للفاتورة ${otherPosition === 'top' ? 'العليا' : 'السفلية'}. اختر موضعها ثم اعتمدها بعد المراجعة.` });
  };

  const handleApproveAndNext = async () => {
    if (currentInvoice.multiInvoiceCheck?.requires_user_selection ||
        (Number(currentInvoice.multiInvoiceCheck?.detected_count || 0) > 1 && !currentInvoice.selectedPosition)) {
      setMsg({ type: 'error', text: 'اكتُشفت أكثر من فاتورة في الصورة. اختر الفاتورة العليا أو السفلية أولاً قبل الاعتماد.' });
      return;
    }
    if (currentDuplicateMatch.isDuplicate) {
      setMsg({
        type: 'error',
        text: `لا يمكن اعتماد هذه الفاتورة لأنها مكررة (${currentDuplicateMatch.reason || 'مطابقة لفاتورة سابقة في نفس العملية'})؛ يتم استبعاد الفواتير المكررة من Excel.`,
      });
      return;
    }
    if (needsType) {
      setMsg({ type: 'error', text: 'يرجى تحديد نوع الفاتورة (مبيعات أو مشتريات) قبل الاعتماد.' });
      return;
    }
    if (missingDate) {
      setMsg({ type: 'error', text: 'يرجى إدخال تاريخ الفاتورة قبل الاعتماد (لا يتم افتراض تاريخ تلقائي).' });
      return;
    }
    if (isSales) {
      const hasAnySales =
        currentInvoice.cashSales !== undefined ||
        currentInvoice.networkSales !== undefined ||
        currentInvoice.cashBalance !== undefined ||
        currentInvoice.cashBoxBalance !== undefined ||
        currentInvoice.networkBalance !== undefined;
      if (!hasAnySales) {
        setMsg({
          type: 'error',
          text: 'يرجى إدخال قيمة المبيعات النقدية (الكاش) أو الشبكة على الأقل قبل اعتماد فاتورة المبيعات.',
        });
        return;
      }
    }

    try {
      if (activeImg?.base64) {
        await saveInvoiceImage(currentInvoice.id, activeImg.base64, activeImg.mimeType, {
          organizationId: operation.id,
          fileName: currentInvoice.imageFileName,
          enqueueSync: true,
        });
      }

      const updated: InvoiceRecord = {
        ...currentInvoice,
        status: 'مكتملة',
        hasImage: Boolean(activeImg?.base64 || currentInvoice.hasImage),
        updatedAt: new Date().toISOString(),
      };
      updateInvoiceInList(updated);
      setMsg({
        type: 'success',
        text: 'تم اعتماد الفاتورة وحفظ جميع حقولها فعلياً؛ وهي جاهزة الآن للتصدير إلى Excel.',
      });

      if (currentIndex < invoices.length - 1) {
        onSelectInvoice(invoices[currentIndex + 1].id);
      }
    } catch (err: any) {
      setMsg({
        type: 'error',
        text: err?.message || 'فشل حفظ الفاتورة في التخزين المحلي.',
      });
    }
  };

  const handleApproveAllAndExportExcel = async () => {
    if (exportingAll) return;
    setExportingAll(true);
    setMsg(null);

    try {
      const nowIso = new Date().toISOString();
      const isEligible = (inv: InvoiceRecord): boolean => {
        if (inv.status !== 'مكتملة' || inv.status === 'فشل' || inv.multiInvoiceCheck?.requires_user_selection ||
            (Number(inv.multiInvoiceCheck?.detected_count || 0) > 1 && !inv.selectedPosition)) return false;
        if (inv.documentType !== 'مبيعات' && inv.documentType !== 'مشتريات') return false;
        if (!inv.invoiceDate || !inv.invoiceDate.trim()) return false;
        if (inv.documentType === 'مبيعات') {
          return (
            inv.cashSales !== undefined ||
            inv.networkSales !== undefined ||
            inv.cashBalance !== undefined ||
            inv.cashBoxBalance !== undefined ||
            inv.networkBalance !== undefined ||
            inv.grandTotal !== undefined
          );
        }
        return true;
      };

      const acceptedPool: InvoiceRecord[] = [];
      const keptCompletedIds = new Set<string>();
      let skippedDuplicates = 0;
      let skippedIncomplete = 0;
      let newlyApproved = 0;

      // Pass 1: preserve existing non-duplicate completed invoices first
      for (const inv of invoices) {
        if (inv.status === 'مكتملة' && isEligible(inv)) {
          if (!findDuplicateInvoice(inv, acceptedPool).isDuplicate) {
            acceptedPool.push(inv);
            keptCompletedIds.add(inv.id);
          }
        }
      }

      // Export only invoices the user explicitly approved in the review screen.
      // Pending/review invoices are never silently approved by an export action.
      const nextInvoices: InvoiceRecord[] = invoices.map((inv) => {
        if (keptCompletedIds.has(inv.id)) return inv;
        if (inv.status !== 'مكتملة') skippedIncomplete += 1;
        return inv;
      });

      const updatedOperation: Operation = {
        ...operation,
        invoices: nextInvoices,
        updatedAt: nowIso,
      };
      onUpdateOperation(updatedOperation);

      if (acceptedPool.length === 0) {
        setMsg({
          type: 'error',
          text:
            skippedIncomplete > 0
              ? `لم يتم العثور على فواتير مكتملة البيانات للاعتماد (${skippedIncomplete} فاتورة ينقصها النوع أو التاريخ).`
              : 'لا توجد فواتير صالحة للاعتماد والتصدير.',
        });
        return;
      }

      const exportResult = await downloadOperationExcel(updatedOperation);
      const totalDupSkipped = skippedDuplicates + exportResult.skippedDuplicates;
      const parts = [
        newlyApproved > 0
          ? `تم اعتماد ${newlyApproved} فاتورة وتصدير ${exportResult.exportedCount} فاتورة إلى ملف Excel (${exportResult.fileName}) دفعة واحدة.`
          : `تم تصدير ${exportResult.exportedCount} فاتورة معتمدة إلى ملف Excel (${exportResult.fileName}) بنجاح.`,
      ];
      if (totalDupSkipped > 0) {
        parts.push(`تم استبعاد ${totalDupSkipped} فاتورة مكررة من الاعتماد ومن ملف Excel.`);
      }
      if (skippedIncomplete > 0) {
        parts.push(`بقيت ${skippedIncomplete} فاتورة للمراجعة لنقص التاريخ أو نوع المستند.`);
      }
      setMsg({ type: 'success', text: parts.join(' ') });
    } catch (err: any) {
      setMsg({
        type: 'error',
        text: err?.message || 'تعذر اعتماد جميع الفواتير وتصدير ملف Excel.',
      });
    } finally {
      setExportingAll(false);
    }
  };

  const handleRunAiForThis = async (selectedPosition?: 'top' | 'bottom') => {
    if (!activeImg?.base64) return;
    setExtractingSingle(true);
    setMsg(null);

    try {
      const res = await authenticatedFetch('/api/extract-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: currentInvoice.id,
          organizationId: operation.id,
          ...(currentInvoice.storagePath ? { storagePath: currentInvoice.storagePath } : { imageBase64: activeImg.base64 }),
          mimeType: activeImg.mimeType || 'image/jpeg',
          fileName: currentInvoice.imageFileName,
          customFields: operation.customFields,
          organizationName: operation.name,
          activityType: operation.activityType,
          manualDocumentType: aiClassifyHint,
          ...(selectedPosition ? { selectedPosition } : {}),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success && data.data) {
        const ext = data.data;
        if (ext.multi_invoice_check?.requires_user_selection) {
          updateInvoiceInList({
            ...currentInvoice,
            multiInvoiceCheck: ext.multi_invoice_check,
            selectedPosition: undefined,
            status: 'تحتاج مراجعة',
            needsHumanReview: true,
            updatedAt: new Date().toISOString(),
          });
          setMsg({ type: 'success', text: 'اكتشف النظام أكثر من فاتورة في الصورة. اختر الفاتورة العليا أو السفلية لمتابعة الاستخراج.' });
          return;
        }
        const classifiedType: DocumentType =
          aiClassifyHint === 'مبيعات' || aiClassifyHint === 'مشتريات'
            ? aiClassifyHint
            : ext.documentType === 'مبيعات' || ext.documentType === 'مشتريات'
            ? ext.documentType
            : 'يحتاج تحديد النوع';

        const updated: InvoiceRecord = {
          ...currentInvoice,
          documentType: classifiedType,
          classificationReason: ext.classificationReason || '',
          invoiceNumber: ext.invoiceNumber || currentInvoice.invoiceNumber,
          invoiceDate: ext.invoiceDate || currentInvoice.invoiceDate,
          day: ext.day || currentInvoice.day,
          issuerName: ext.issuerName || currentInvoice.issuerName,
          clientName: ext.clientName || currentInvoice.clientName,
          issuerTaxId: ext.issuerTaxId || currentInvoice.issuerTaxId,
          clientTaxId: ext.clientTaxId || currentInvoice.clientTaxId,
          currency: ext.currency || currentInvoice.currency,
          subtotal: toOptionalNum(ext.subtotal) ?? currentInvoice.subtotal,
          taxAmount: toOptionalNum(ext.taxAmount) ?? currentInvoice.taxAmount,
          taxRate: toOptionalNum(ext.taxRate) ?? currentInvoice.taxRate,
          discount: toOptionalNum(ext.discount) ?? currentInvoice.discount,
          pricesIncludeTax: typeof ext.pricesIncludeTax === 'boolean' ? ext.pricesIncludeTax : currentInvoice.pricesIncludeTax,
          additionalFees: Array.isArray(ext.additionalFees) ? ext.additionalFees : currentInvoice.additionalFees,
          additionalFeesTotal: toOptionalNum(ext.additionalFeesTotal) ?? currentInvoice.additionalFeesTotal,
          lineDiscountTotal: toOptionalNum(ext.lineDiscountTotal) ?? currentInvoice.lineDiscountTotal,
          grandTotal: toOptionalNum(ext.grandTotal) ?? currentInvoice.grandTotal,
          cashSales: toOptionalNum(ext.cashSales) ?? currentInvoice.cashSales,
          networkSales: toOptionalNum(ext.networkSales) ?? currentInvoice.networkSales,
          notes: ext.notes || currentInvoice.notes,
          selectedPosition: selectedPosition || currentInvoice.selectedPosition,
          multiInvoiceCheck: ext.multi_invoice_check || currentInvoice.multiInvoiceCheck,
          needsHumanReview: Boolean(ext.needs_human_review ?? ext.needsHumanReview ?? false),
          auditNotes: Array.isArray(ext.audit_notes) ? ext.audit_notes : (Array.isArray(ext.auditNotes) ? ext.auditNotes : (Array.isArray(ext.math_audit?.issues) ? ext.math_audit.issues : currentInvoice.auditNotes)),
          unclearFields: Array.isArray(ext.unclear_fields) ? ext.unclear_fields : (Array.isArray(ext.unclearFields) ? ext.unclearFields : currentInvoice.unclearFields),
          imageSha256: ext.image_sha256 || currentInvoice.imageSha256,
          invoiceDataFingerprint: ext.invoice_data_fingerprint || currentInvoice.invoiceDataFingerprint,
          combinedFingerprint: ext.fingerprint || currentInvoice.combinedFingerprint,
          extraColumnsData: {
            ...(currentInvoice.extraColumnsData || {}),
            ...(ext.image_sha256 ? { imageSha256: ext.image_sha256 } : {}),
            ...(ext.invoice_data_fingerprint ? { invoiceDataFingerprint: ext.invoice_data_fingerprint } : {}),
            ...(ext.fingerprint ? { combinedFingerprint: ext.fingerprint } : {}),
            ...(selectedPosition ? { selectedPosition } : {}),
          },
          items: Array.isArray(ext.items)
            ? ext.items.map((it: any) => ({
                id: generateUuid(),
                name: String(it?.name || ''),
                code: it?.code ? String(it.code) : (it?.sku ? String(it.sku) : undefined),
                sku: it?.sku ? String(it.sku) : (it?.code ? String(it.code) : undefined),
                discountPercent: toOptionalNum(it?.discountPercent),
                discountType: it?.discountType === 'percent' ? 'percent' : 'amount',
                quantity: toOptionalNum(it?.quantity),
                unit: it?.unit ? String(it.unit) : undefined,
                unitPrice: toOptionalNum(it?.unitPrice),
                discount: toOptionalNum(it?.discount),
                tax: toOptionalNum(it?.tax),
                total: toOptionalNum(it?.total),
              }))
            : currentInvoice.items,
          customFieldsValues: {
            ...(currentInvoice.customFieldsValues || {}),
            ...(ext.customFieldsExtracted && typeof ext.customFieldsExtracted === 'object' ? ext.customFieldsExtracted : {}),
            ...(ext.paymentMethod ? { __official_payment_method: ext.paymentMethod } : {}),
          },
          status: 'تحتاج مراجعة',
          errorMessage: undefined,
          updatedAt: new Date().toISOString(),
        };
        updateInvoiceInList(updated);
        setMsg({ type: 'success', text: 'تم استخراج بيانات الفاتورة وتصنيفها عبر Gemini AI.' });
      } else {
        setMsg({ type: 'error', text: data.error || 'فشل الاستخراج الذكي' });
      }
    } catch (err: any) {
      setMsg({ type: 'error', text: err.message || 'خطأ في الاتصال بالخادم' });
    } finally {
      setExtractingSingle(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-100 p-2 text-slate-950 sm:p-3">
      {/* Top Header & Navigation */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5 shadow-xs sm:px-3">
        <div className="flex items-center gap-3">
          <button
            onClick={onBackToDashboard}
            className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-200 sm:px-3"
          >
            العودة للوحة التحكم
          </button>
          <div className="h-5 w-px bg-slate-300"></div>
          <span className="text-sm font-bold text-slate-800">
            فاتورة {currentIndex + 1} من {invoices.length}
          </span>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              currentInvoice.status === 'مكتملة'
                ? 'bg-emerald-100 text-emerald-800'
                : currentInvoice.status === 'فشل'
                ? 'bg-red-100 text-red-800'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {currentInvoice.status}
          </span>
          {currentInvoice.entryMethod && (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">
              {currentInvoice.entryMethod === 'manual' ? 'إدخال يدوي' : 'ذكاء اصطناعي'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            disabled={currentIndex === 0}
            onClick={() => onSelectInvoice(invoices[currentIndex - 1].id)}
            className="flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
            <span>السابق</span>
          </button>
          <button
            disabled={currentIndex >= invoices.length - 1}
            onClick={() => onSelectInvoice(invoices[currentIndex + 1].id)}
            className="flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          >
            <span>التالي</span>
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`mx-1 my-1 flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
            msg.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-red-50 border border-red-200 text-red-800'
          }`}
        >
          {msg.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
          )}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Warnings for missing critical fields or duplicates */}
      {(hasDuplicateWarning || needsType || missingDate || missingCashNetworkSplit || currentInvoice.errorMessage) && (
        <div className="mx-1 my-1 max-h-24 shrink-0 space-y-1 overflow-y-auto">
          {hasDuplicateWarning && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>
                فاتورة مكررة ({currentDuplicateMatch.reason || currentInvoice.classificationReason}) — يتم استبعادها تلقائياً من الاعتماد ومن ملف Excel.
              </span>
            </div>
          )}
          {currentInvoice.errorMessage && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>خطأ الاستخراج السابق: {currentInvoice.errorMessage}</span>
            </div>
          )}
          {needsType && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                يحتاج تحديد النوع: لم يحسم الذكاء الاصطناعي ما إذا كانت الفاتورة مبيعات أم مشتريات. يرجى اختيار التصنيف الصحيح أدناه.
              </span>
            </div>
          )}
          {missingDate && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>تاريخ الفاتورة غير مقروء أو غير موجود. يرجى إدخال التاريخ يدوياً قبل الاعتماد.</span>
            </div>
          )}
          {missingCashNetworkSplit && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                تقسيم المبيعات بين الكاش والشبكة غير مذكور في الفاتورة
                {currentInvoice.grandTotal !== undefined
                  ? ` (الإجمالي المستخرج: ${currentInvoice.grandTotal.toFixed(2)})`
                  : ''}
                . لم يتم افتراض أي تقسيم تلقائي؛ يرجى إدخالهما يدوياً.
              </span>
            </div>
          )}
        </div>
      )}

      {currentInvoice.multiInvoiceCheck?.requires_user_selection && (
        <div className="shrink-0 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-950">
          <div className="mb-2 flex items-center gap-2 text-sm font-extrabold">
            <AlertTriangle className="h-5 w-5" />
            اكتُشفت {currentInvoice.multiInvoiceCheck.detected_count} فواتير داخل الصورة — اختر الفاتورة المطلوبة
          </div>
          <p className="mb-3 text-xs">لن يتم اعتماد الفاتورتين معاً أو احتساب أي مبلغ مزدوج. اختر واحدة للمتابعة، وسيبقى التصدير معطلاً حتى اعتمادها.</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(['top', 'bottom'] as const).map((position) => {
              const candidate = currentInvoice.multiInvoiceCheck?.candidates.find((item) => item.position === position);
              return (
                <div key={position} className="rounded-lg border border-amber-300 bg-white p-3">
                  <div className="mb-1 font-bold">{position === 'top' ? 'الفاتورة العليا' : 'الفاتورة السفلية'}</div>
                  <div className="text-xs text-slate-700">المورد: {candidate?.issuerName || 'غير واضح'}</div>
                  <div className="text-xs text-slate-700">رقم الفاتورة: {candidate?.invoiceNumber || 'غير واضح'}</div>
                  <div className="text-xs text-slate-700">الإجمالي: {candidate?.grandTotal ?? 'غير واضح'}</div>
                  <div className="mb-2 text-xs text-slate-500">الثقة: {Math.round((candidate?.confidence || 0) * 100)}%</div>
                  <button type="button" disabled={extractingSingle} onClick={() => void handleRunAiForThis(position)}
                    className="w-full rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                    {position === 'top' ? 'اعتماد الفاتورة العليا' : 'اعتماد الفاتورة السفلية'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {currentInvoice.selectedPosition && Number(currentInvoice.multiInvoiceCheck?.detected_count || 0) > 1 && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sky-950">
          <div className="text-xs">تم اختيار {currentInvoice.selectedPosition === 'top' ? 'الفاتورة العليا' : 'الفاتورة السفلية'}. يمكنك إبقاء هذه الفاتورة أو إنشاء سجل مستقل للفاتورة الأخرى.</div>
          <button type="button" onClick={handleCreateOtherInvoiceRecord} className="rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white">
            معالجة الفاتورة {currentInvoice.selectedPosition === 'top' ? 'السفلية' : 'العليا'} أيضاً كسجل مستقل
          </button>
        </div>
      )}
      {currentInvoice.needsHumanReview && (
        <div className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <div className="font-bold">تحتاج هذه الفاتورة إلى مراجعة بشرية</div>
          {(currentInvoice.auditNotes || []).map((note, index) => <div key={index}>• {note}</div>)}
          {(currentInvoice.unclearFields || []).length > 0 && <div className="mt-1">الحقول غير الواضحة: {currentInvoice.unclearFields?.join('، ')}</div>}
        </div>
      )}

      {/* Split Screen Layout: Fixed/Sticky Image Viewer (Left) + Independent Scrollable Form Fields (Right) */}
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(240px,52dvh)_minmax(0,1fr)] gap-2 overflow-hidden p-1 lg:grid-cols-12 lg:grid-rows-1 lg:gap-3">
        {/* Left Column (Sticky Image Viewer - remains fixed and visible while scrolling form fields on desktop; top fixed container on mobile) */}
        <div className="flex min-h-0 flex-col gap-2 overflow-hidden lg:col-span-7">
          <div ref={imageViewerRef} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-white">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold truncate max-w-[200px]">
                  {currentInvoice.imageFileName || 'معاينة المستند'}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setZoom((z) => Math.min(z + 0.25, 3.5))}
                  className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 transition"
                  title="تكبير"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setZoom((z) => Math.max(z - 0.25, 0.5))}
                  className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 transition"
                  title="تصغير"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setImageRotation((angle) => (angle + 90) % 360)}
                  className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 transition"
                  title="تدوير الصورة 90 درجة"
                  aria-label="تدوير الصورة 90 درجة"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button onClick={() => setHighContrast((value) => !value)}
                  className={`p-1.5 rounded-lg transition ${highContrast ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
                  title="تحسين وضوح الحبر الباهت" aria-label="تحسين وضوح الحبر الباهت">
                  <Contrast className="w-4 h-4" />
                </button>
                <button onClick={() => {
                  const element = imageViewerRef.current;
                  if (!element) return;
                  if (document.fullscreenElement) void document.exitFullscreen();
                  else if (element.requestFullscreen) void element.requestFullscreen();
                }} className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 transition"
                  title="ملء الشاشة" aria-label="ملء الشاشة">
                  <Maximize2 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => { setZoom(1); setImageRotation(0); setPan({ x: 0, y: 0 }); setHighContrast(false); }}
                  className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 transition"
                  title="إعادة ضبط"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-slate-950 p-0">
              {activeImg?.base64 ? (
                activeImg.mimeType === 'application/pdf' ? (
                  <embed
                    src={activeImageObjectUrl || `data:application/pdf;base64,${activeImg.base64}`}
                    type="application/pdf"
                    className="h-full min-h-[220px] w-full rounded-lg"
                  />
                ) : (
                  <img
                    src={activeImageObjectUrl || `data:${activeImg.mimeType || 'image/jpeg'};base64,${activeImg.base64}`}
                    alt="معاينة الفاتورة"
                    onClick={() => { if (zoom <= 1) setImageLightboxOpen(true); }}
                    onDoubleClick={() => setZoom((value) => value > 1 ? 1 : 2.5)}
                    onPointerDown={(event) => {
                      if (zoom <= 1) return;
                      dragRef.current = { x: event.clientX, y: event.clientY, originX: pan.x, originY: pan.y };
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                      if (!dragRef.current) return;
                      setPan({
                        x: dragRef.current.originX + event.clientX - dragRef.current.x,
                        y: dragRef.current.originY + event.clientY - dragRef.current.y,
                      });
                    }}
                    onPointerUp={() => { dragRef.current = null; }}
                    onPointerCancel={() => { dragRef.current = null; }}
                    onWheel={(event) => {
                      if (!event.ctrlKey) return;
                      event.preventDefault();
                      setZoom((value) => Math.max(0.5, Math.min(3.5, value + (event.deltaY < 0 ? 0.15 : -0.15))));
                    }}
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) rotate(${imageRotation}deg) scale(${zoom})`,
                      transformOrigin: currentInvoice.selectedPosition === 'bottom' ? 'bottom center' : currentInvoice.selectedPosition === 'top' ? 'top center' : 'center center',
                      transition: dragRef.current ? 'none' : 'transform 0.15s ease',
                      filter: highContrast ? 'contrast(1.55) brightness(1.08) grayscale(0.2)' : 'none',
                      touchAction: zoom > 1 ? 'none' : 'auto',
                    }}
                    className={`h-full w-full max-h-full max-w-full object-contain rounded-none shadow-none ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
                  />
                )
              ) : (
                <div className="text-slate-400 text-xs py-12 text-center">لا توجد صورة مرفقة (إدخال يدوي)</div>
              )}
            </div>

            {activeImg?.base64 && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-900 px-2 py-1.5">
                <select
                  value={aiClassifyHint}
                  onChange={(e) => setAiClassifyHint(e.target.value as 'auto' | 'مبيعات' | 'مشتريات')}
                  disabled={extractingSingle}
                  aria-label="تصنيف الفاتورة للذكاء الاصطناعي"
                  className="max-w-[118px] rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-100 outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="auto">تلقائي (AI)</option>
                  <option value="مبيعات">مبيعات</option>
                  <option value="مشتريات">مشتريات</option>
                </select>
                <button
                  onClick={handleRunAiForThis}
                  disabled={extractingSingle}
                  title="إعادة تحليل بالذكاء الاصطناعي" aria-label="إعادة تحليل بالذكاء الاصطناعي" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-500 disabled:bg-slate-700"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="sr-only">{extractingSingle ? 'جاري التحليل...' : 'إعادة تحليل بالـ AI'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Thumbnails strip */}
          {invoices.length > 1 && (
            <div className="shrink-0 space-y-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600">فواتير الدفعة ({invoices.length})</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {invoices.map((inv, idx) => {
                  const thumb = inv.imageBase64
                    ? { base64: inv.imageBase64, mimeType: inv.imageMimeType || 'image/jpeg' }
                    : hydratedImages[inv.id];
                  return (
                    <button
                      key={inv.id}
                      onClick={() => onSelectInvoice(inv.id)}
                      className={`w-12 h-12 rounded-xl border-2 shrink-0 overflow-hidden relative transition ${
                        inv.id === currentInvoice.id
                          ? 'border-emerald-600 ring-2 ring-emerald-500/20'
                          : 'border-slate-200 opacity-60 hover:opacity-100'
                      }`}
                    >
                      {thumb?.base64 && thumb.mimeType !== 'application/pdf' ? (
                        <img
                          src={`data:${thumb.mimeType};base64,${thumb.base64}`}
                          alt={`فاتورة ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-slate-100 flex items-center justify-center text-[10px] font-bold">
                          {idx + 1}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Column (Scrollable Form Fields Area with NO duplicate fields) */}
        <div className="min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-xs sm:p-4 lg:col-span-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="font-extrabold text-lg text-slate-900">
                {isSales
                  ? 'حقول ورقة المبيعات (من قالب Excel الرسمي)'
                  : isPurchases
                  ? 'حقول ورقة المشتريات والموردين (من قالب Excel الرسمي)'
                  : 'تحديد نوع الفاتورة لعرض حقول Excel'}
              </h3>
              <p className="text-xs text-slate-500">
                جميع الأعمدة مقروءة ديناميكياً من القالب الرسمي وتُحفظ لكل فاتورة بشكل مستقل (بدون أي حقول مكررة)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleApproveAndNext}
                disabled={exportingAll}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>حفظ واعتماد الفاتورة لـ Excel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleApproveAllAndExportExcel()}
                disabled={exportingAll || extractingSingle || invoices.length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-bold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
                title="تصدير الفواتير التي اعتمدتها يدوياً فقط إلى ملف Excel"
              >
                {exportingAll ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                )}
                <span>{exportingAll ? 'جاري الاعتماد والتصدير...' : 'تصدير الفواتير المعتمدة إلى Excel'}</span>
              </button>
            </div>
          </div>

          {/* Independent Document Type Selector per Invoice */}
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800">تصنيف الفاتورة (الورقة المستهدفة في Excel):</label>
              {currentInvoice.classificationReason && (
                <span className="text-[11px] text-slate-500">سبب التصنيف: {currentInvoice.classificationReason}</span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['مبيعات', 'مشتريات', 'يحتاج تحديد النوع'] as DocumentType[]).map((typeOpt) => (
                <button
                  key={typeOpt}
                  type="button"
                  onClick={() => {
                    handleFieldChange('documentType', typeOpt);
                    setAiClassifyHint(typeOpt === 'يحتاج تحديد النوع' ? 'auto' : typeOpt);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition ${
                    currentInvoice.documentType === typeOpt
                      ? typeOpt === 'يحتاج تحديد النوع'
                        ? 'bg-amber-100 border-amber-500 text-amber-900'
                        : 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {typeOpt}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Excel Fields */}
          {activeSheetInfo ? (
            <DynamicTemplateFields
              sheetInfo={activeSheetInfo}
              invoice={currentInvoice}
              onUpdateInvoice={handleUpdateCurrentInvoice}
            />
          ) : needsType ? (
            <div className="p-6 text-center rounded-2xl border border-dashed border-amber-300 bg-amber-50/40 text-xs text-amber-900">
              يرجى اختيار <strong>مبيعات</strong> أو <strong>مشتريات</strong> أعلاه لعرض جميع أعمدة ورقة Excel المقابلة.
            </div>
          ) : (
            <div className="text-xs text-slate-500 py-4 text-center">جاري تحميل حقول القالب الرسمي...</div>
          )}

          {/* Editable invoice line items with live totals */}
          <div className="mt-4 border-t border-slate-200 pt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={Boolean(currentInvoice.pricesIncludeTax)}
                  onChange={(event) => handleFieldChange('pricesIncludeTax', event.target.checked)} />
                الأسعار شاملة الضريبة
              </label>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">أصناف الفاتورة</h4>
                <p className="text-[10px] text-slate-500">يمكن تعديل الكمية والسعر والخصم والضريبة؛ يعاد حساب الإجماليات تلقائياً.</p>
              </div>
              <button type="button" onClick={() => handleUpdateCurrentInvoice((prev) => ({
                ...prev,
                items: [...(prev.items || []), { id: generateUuid(), name: '', quantity: 1, unitPrice: 0, discount: 0, tax: 0, total: 0 }],
              }))} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white">إضافة صنف</button>
            </div>
            {(currentInvoice.items || []).length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-3 text-center text-xs text-slate-500">لا توجد أصناف مستخرجة. يمكنك إضافتها يدوياً.</div>
            ) : (
              <div className="space-y-2">
                {currentInvoice.items.map((item, index) => (
                  <div key={item.id || index} className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700">الصنف {index + 1}</span>
                      <button type="button" onClick={() => handleUpdateCurrentInvoice((prev) => ({
                        ...prev,
                        items: prev.items.filter((_, itemIndex) => itemIndex !== index),
                      }))} className="text-[10px] font-bold text-red-600">حذف</button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <label className="col-span-2 text-[10px] text-slate-600 sm:col-span-2">اسم الصنف
                        <input value={item.name || ''} onChange={(e) => {
                          const nextItems = currentInvoice.items.map((row, rowIndex) => rowIndex === index ? { ...row, name: e.target.value } : row);
                          handleUpdateCurrentInvoice((prev) => ({ ...prev, items: nextItems }));
                        }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs" />
                      </label>
                      {([
                        ['quantity', 'الكمية'],
                        ['unitPrice', 'سعر الوحدة'],
                        ['discount', 'الخصم بالمبلغ'],
                        ['discountPercent', 'نسبة الخصم %'],
                        ['tax', 'الضريبة'],
                        ['total', 'الإجمالي'],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="text-[10px] text-slate-600">{label}
                          <input type="number" step="any" value={item[field] ?? ''} onChange={(e) => {
                            const value = toOptionalNum(e.target.value);
                            const nextItems = currentInvoice.items.map((row, rowIndex) => {
                              if (rowIndex !== index) return row;
                              const next = { ...row, [field]: value };
                              if (field !== 'total') {
                                const quantity = Number(next.quantity || 0);
                                const base = quantity * Number(next.unitPrice || 0);
                                const lineDiscount = next.discountType === 'percent'
                                  ? base * Number(next.discountPercent || 0) / 100
                                  : Number(next.discount || 0);
                                next.total = Math.max(0, base - lineDiscount + (currentInvoice.pricesIncludeTax ? 0 : Number(next.tax || 0)));
                              }
                              return next;
                            });
                            const subtotal = nextItems.reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0) * Number(row.unitPrice || 0) -
                              (row.discountType === 'percent'
                                ? Number(row.quantity || 0) * Number(row.unitPrice || 0) * Number(row.discountPercent || 0) / 100
                                : Number(row.discount || 0))), 0);
                            const taxAmount = nextItems.reduce((sum, row) => sum + Number(row.tax || 0), 0);
                            const grandTotal = subtotal + (currentInvoice.pricesIncludeTax ? 0 : taxAmount) -
                              Number(currentInvoice.discount || 0) + Number(currentInvoice.additionalFeesTotal || 0);
                            handleUpdateCurrentInvoice((prev) => ({ ...prev, items: nextItems, subtotal, taxAmount, grandTotal }));
                          }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs" />
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="text-[10px] text-slate-600">رمز SKU
                        <input value={item.sku || item.code || ''} onChange={(e) => {
                          const nextItems = currentInvoice.items.map((row, rowIndex) => rowIndex === index ? { ...row, sku: e.target.value, code: e.target.value } : row);
                          handleUpdateCurrentInvoice((prev) => ({ ...prev, items: nextItems }));
                        }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs" />
                      </label>
                      <label className="text-[10px] text-slate-600">نوع الخصم
                        <select value={item.discountType || 'amount'} onChange={(e) => {
                          const nextItems = currentInvoice.items.map((row, rowIndex) => rowIndex === index ? { ...row, discountType: e.target.value as 'amount' | 'percent' } : row);
                          handleUpdateCurrentInvoice((prev) => ({ ...prev, items: nextItems }));
                        }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs">
                          <option value="amount">مبلغ</option><option value="percent">نسبة مئوية</option>
                        </select>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Secondary Supplementary Metadata (Strictly NO duplicates with template columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">اسم العميل (اختياري)</label>
              <input
                type="text"
                value={currentInvoice.clientName || ''}
                onChange={(e) => handleFieldChange('clientName', e.target.value)}
                placeholder="—"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50 text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">العملة</label>
              <input
                type="text"
                value={currentInvoice.currency || ''}
                onChange={(e) => handleFieldChange('currency', e.target.value)}
                placeholder="SAR"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50 text-slate-800"
              />
            </div>
          </div>

          {(operation.customFields || []).length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-2">
              <h4 className="text-xs font-bold text-slate-800">الحقول المخصصة للمؤسسة</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {operation.customFields.map((cf) => {
                  const currentVal =
                    currentInvoice.customFieldsValues?.[cf.id] ??
                    currentInvoice.customFieldsValues?.[cf.name] ??
                    '';
                  return (
                    <div key={cf.id}>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {cf.name} ({cf.excelSheet})
                      </label>
                      {cf.type === 'قائمة خيارات' && cf.options?.length ? (
                        <select
                          value={currentVal}
                          onChange={(e) =>
                            handleFieldChange('customFieldsValues', {
                              ...currentInvoice.customFieldsValues,
                              [cf.id]: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white text-slate-800"
                        >
                          <option value="">اختر...</option>
                          {cf.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={
                            cf.type === 'تاريخ'
                              ? 'date'
                              : cf.type === 'رقم' || cf.type === 'مبلغ' || cf.type === 'نسبة'
                              ? 'number'
                              : 'text'
                          }
                          value={currentVal}
                          onChange={(e) =>
                            handleFieldChange('customFieldsValues', {
                              ...currentInvoice.customFieldsValues,
                              [cf.id]: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white text-slate-800"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات إضافية</label>
            <textarea
              rows={2}
              value={currentInvoice.notes || ''}
              onChange={(e) => handleFieldChange('notes', e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs outline-none bg-white text-slate-800"
            />
          </div>
        </div>
      </div>
      {imageLightboxOpen && activeImg?.base64 && activeImg.mimeType !== 'application/pdf' && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 p-3" role="dialog" aria-modal="true" aria-label="عرض صورة الفاتورة كاملة" onClick={() => setImageLightboxOpen(false)}>
          <div className="relative flex h-[58dvh] w-[94vw] items-center justify-center overflow-hidden rounded-xl bg-black p-2 md:h-[92dvh] md:w-1/2" onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => setImageLightboxOpen(false)} className="absolute right-2 top-2 z-10 rounded-lg bg-white/15 px-3 py-2 text-sm font-bold text-white">إغلاق</button>
            <button type="button" onClick={() => setImageRotation((angle) => (angle + 90) % 360)} className="absolute left-2 top-2 z-10 rounded-lg bg-white/15 px-3 py-2 text-sm font-bold text-white">تدوير 90°</button>
            <img src={`data:${activeImg.mimeType || 'image/jpeg'};base64,${activeImg.base64}`} alt="صورة الفاتورة كاملة" className="h-full w-full max-h-full max-w-full object-contain" style={{ transform: `rotate(${imageRotation}deg)`, maxWidth: imageRotation % 180 === 90 ? "58dvh" : "100%", maxHeight: imageRotation % 180 === 90 ? "94vw" : "100%" }} />
          </div>
        </div>
      )}
    </div>
  );
};
